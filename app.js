const express = require("express");
const fs = require("fs");
const path = require("path");

const MOVIE_DIR = "/mnt/3TB/恋乃夜まい_YT_Data/@koinoyamaich/movie";
const THUMB_DIR = "/mnt/3TB/恋乃夜まい_YT_Data/@koinoyamaich/thumbnail";
const PORT = 18080;

// 一覧の読み込み制限（初期表示 & 追加読み込みの単位）
const DEFAULT_LIMIT = 200;
// 一覧の表示上限（暴走防止）
const MAX_LIMIT = 2000;

const app = express();
app.disable("x-powered-by");

// 動画ファイル配信（Range対応）
app.use("/media/movie", express.static(MOVIE_DIR, { fallthrough: false }));

// サムネ配信
app.use("/media/thumb", express.static(THUMB_DIR, { fallthrough: false }));

// UI(JS/CSS) 配信（player.js / player.css を置く）
app.use(
  "/static",
  express.static(path.join(__dirname, "public"), {
    fallthrough: false,
    etag: true,
    maxAge: 0, // 開発中は0推奨
  })
);

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/**
 * sort:
 *  - mtime_desc (default) 更新時刻 新→旧
 *  - mtime_asc  更新時刻 旧→新
 *  - name_asc   名前 A→Z
 *  - name_desc  名前 Z→A
 *  - size_desc  サイズ 大→小
 *  - size_asc   サイズ 小→大
 */
function listMovies(sortKey = "mtime_desc") {
  const names = fs.readdirSync(MOVIE_DIR);
  const files = [];
  for (const name of names) {
    const p = path.join(MOVIE_DIR, name);
    try {
      const st = fs.statSync(p);
      if (!st.isFile()) continue;
      if (!/\.(mp4|mkv|webm|mov)$/i.test(name)) continue;
      files.push({ name, mtimeMs: st.mtimeMs, size: st.size });
    } catch {}
  }

  const cmp =
    {
      mtime_desc: (a, b) => b.mtimeMs - a.mtimeMs,
      mtime_asc: (a, b) => a.mtimeMs - b.mtimeMs,
      name_asc: (a, b) => a.name.localeCompare(b.name, "ja"),
      name_desc: (a, b) => b.name.localeCompare(a.name, "ja"),
      size_desc: (a, b) => b.size - a.size,
      size_asc: (a, b) => a.size - b.size,
    }[sortKey] || ((a, b) => b.mtimeMs - a.mtimeMs);

  files.sort(cmp);
  return files;
}

/**
 * 動画ファイル名からサムネURLを推測する（DBなし前提）
 * 例: foo.mp4 -> thumbnail/foo.jpg|webp|png|jpeg を順に探索
 * 見つからなければ null
 */
function findThumbUrl(movieName) {
  if (movieName.includes("/") || movieName.includes("\\") || movieName.includes("..")) return null;

  const base = path.parse(movieName).name;
  const candidates = [`${base}.webp`, `${base}.jpg`, `${base}.jpeg`, `${base}.png`];

  for (const file of candidates) {
    const abs = path.join(THUMB_DIR, file);
    try {
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        return `/media/thumb/${encodeURIComponent(file)}`;
      }
    } catch {}
  }
  return null;
}

function clampInt(v, def, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  const i = Math.floor(n);
  return Math.max(min, Math.min(max, i));
}

/**
 * 追加読み込み用API（無限スクロール）
 * - q, sort は / と同じ
 * - offset から DEFAULT_LIMIT 件返す
 * - MAX_LIMIT を超える表示はサーバ側で打ち切る
 */
app.get("/api/list", (req, res) => {
  const q = (req.query.q || "").trim().toLowerCase();
  const sort = (req.query.sort || "mtime_desc").trim();
  const offset = clampInt(req.query.offset, 0, 0, 1_000_000_000);

  // 1回の追加量（クライアントから変更可能にすると暴走しやすいので固定推奨）
  const limit = clampInt(req.query.limit, DEFAULT_LIMIT, 1, DEFAULT_LIMIT);

  let files = listMovies(sort);
  if (q) files = files.filter((f) => f.name.toLowerCase().includes(q));

  const total = files.length;
  const hardMax = Math.min(total, MAX_LIMIT);

  const safeOffset = Math.min(offset, hardMax);
  const end = Math.min(safeOffset + limit, hardMax);

  const slice = files.slice(safeOffset, end);
  const items = slice.map((f) => {
    const thumbUrl = findThumbUrl(f.name);
    return {
      name: f.name,
      href: `/watch?f=${encodeURIComponent(f.name)}`,
      thumbUrl, // null の場合あり
    };
  });

  res.json({
    total,
    hardMax, // 表示してよい最大件数（MAX_LIMIT と total の小さい方）
    offset: safeOffset,
    nextOffset: end,
    batch: items.length,
    hasMore: end < hardMax,
    items,
  });
});

app.get("/", (req, res) => {
  const q = (req.query.q || "").trim().toLowerCase();
  const sort = (req.query.sort || "mtime_desc").trim();

  // 互換性のため limit クエリは残す（直リンクや既存ブックマーク対策）
  // ただし初期表示は最大 MAX_LIMIT までに丸める
  const limit = clampInt(req.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);

  let files = listMovies(sort);
  if (q) files = files.filter((f) => f.name.toLowerCase().includes(q));

  const total = files.length;
  const hardMax = Math.min(total, MAX_LIMIT);

  const shown = Math.min(limit, hardMax);
  const hasMore = shown < hardMax;

  const items = files
    .slice(0, shown)
    .map((f) => {
      const thumbUrl = findThumbUrl(f.name);
      const thumbHtml = thumbUrl
        ? `<img class="thumb" loading="lazy" src="${thumbUrl}" alt="">`
        : `<div class="thumb ph">No Thumb</div>`;

      return `
      <a class="item" href="/watch?f=${encodeURIComponent(f.name)}">
        ${thumbHtml}
        <div class="meta">
          <div class="title">${escapeHtml(f.name)}</div>
        </div>
      </a>
    `;
    })
    .join("");

  // sortの選択肢
  const sortOptions = [
    ["mtime_desc", "更新: 新→旧 (default)"],
    ["mtime_asc", "更新: 旧→新"],
    ["name_asc", "名前: A→Z"],
    ["name_desc", "名前: Z→A"],
    ["size_desc", "サイズ: 大→小"],
    ["size_asc", "サイズ: 小→大"],
  ]
    .map(([v, label]) => {
      const sel = v === sort ? "selected" : "";
      return `<option value="${v}" ${sel}>${label}</option>`;
    })
    .join("");

  res.type("html").send(`
<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Local Player</title>
<style>
  /* Topへ戻る（右下固定） */
  #toTop{
    position:fixed;
    right:14px;
    bottom:14px;
    z-index:999;
    padding:10px 12px;
    border-radius:999px;
    border:1px solid #333;
    background:#131722;
    color:#fff;
    cursor:pointer;
    display:none;             /* 最初は非表示 */
    box-shadow:0 8px 24px rgba(0,0,0,.35);
  }
  #toTop:hover{border-color:#556;}

  body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;margin:0;background:#0f1115;color:#e7e7e7;}
  header{padding:12px 16px;position:sticky;top:0;background:#0f1115;border-bottom:1px solid #222;z-index:10;}
  .bar{display:flex;gap:10px;align-items:center;max-width:1100px;margin:0 auto;}
  form{display:flex;gap:8px;flex:1;min-width:0;}
  input,button,select{padding:10px;border-radius:10px;border:1px solid #333;background:#131722;color:#fff;}
  input{flex:1;min-width:120px;}
  select{max-width:260px;}
  .right{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;}
  .pill{font-size:12px;color:#9aa3b2;border:1px solid #222;background:#0f1220;padding:8px 10px;border-radius:999px;white-space:nowrap;}

  .list{padding:14px;display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));max-width:1100px;margin:0 auto;}
  .item{display:flex;flex-direction:column;text-decoration:none;color:inherit;border:1px solid #222;border-radius:14px;background:#111522;overflow:hidden;transition-duration:0.3s;}
  .item:hover{border-color:#334;transform: scale(1.05);}
  .thumb{width:100%;aspect-ratio:16/9;object-fit:cover;display:block;background:#000;}
  .thumb.ph{display:grid;place-items:center;color:#666;font-size:12px;}
  .meta{padding:10px 12px;}
  .title{font-size:12px;line-height:1.4;color:#ddd;word-break:break-all;}

  .morewrap{max-width:1100px;margin:0 auto 24px;padding:0 14px;}
  .moreinfo{color:#8e95a3;font-size:12px;margin:12px 0;}
  .sentinel{height:1px;}
</style>
</head>
<body>
<header>
  <div class="bar">
    <form method="get" action="/">
      <input name="q" value="${escapeHtml(q)}" placeholder="ファイル名検索"/>
      <input type="hidden" name="limit" value="${shown}">
      <select name="sort">
        ${sortOptions}
      </select>
      <button type="submit">適用</button>
    </form>

    <div class="right">
      <div class="pill">表示: ${shown.toLocaleString()} / ${hardMax.toLocaleString()}</div>
      <div class="pill">max=${MAX_LIMIT.toLocaleString()}（上限）</div>
    </div>
  </div>
</header>

<div class="list" id="listRoot">${
    items || `<div style="color:#888;padding:16px;max-width:1100px;margin:0 auto;">該当なし</div>`
  }</div>

<div class="morewrap">
  <div class="moreinfo" id="moreInfo"></div>
  <div id="sentinel" class="sentinel"></div>
</div>

<button id="toTop" type="button" aria-label="トップに戻る">▲ Top</button>

<script>
(() => {
  const q = ${JSON.stringify(q)};
  const sort = ${JSON.stringify(sort)};
  const batchSize = ${DEFAULT_LIMIT};
  const hardMax = ${hardMax};

  let nextOffset = ${shown};
  let loading = false;
  let done = ${hasMore ? "false" : "true"};

  const listRoot = document.getElementById("listRoot");
  const sentinel = document.getElementById("sentinel");
  const moreInfo = document.getElementById("moreInfo");

  function updateInfo() {
    if (hardMax === 0) {
      moreInfo.textContent = "";
      return;
    }
    moreInfo.textContent = done
      ? \`全 \${hardMax.toLocaleString()} 件 表示（上限 ${MAX_LIMIT.toLocaleString()}）\`
      : \`\${Math.min(nextOffset, hardMax).toLocaleString()} / \${hardMax.toLocaleString()} 件 表示中（自動読み込み）\`;
  }

  function renderItem(it) {
    const a = document.createElement("a");
    a.className = "item";
    a.href = it.href;

    if (it.thumbUrl) {
      const img = document.createElement("img");
      img.className = "thumb";
      img.loading = "lazy";
      img.src = it.thumbUrl;
      img.alt = "";
      a.appendChild(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "thumb ph";
      ph.textContent = "No Thumb";
      a.appendChild(ph);
    }

    const meta = document.createElement("div");
    meta.className = "meta";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = it.name;
    meta.appendChild(title);
    a.appendChild(meta);

    return a;
  }

  async function loadMore() {
    if (loading || done) return;
    if (nextOffset >= hardMax) { done = true; updateInfo(); return; }

    loading = true;
    updateInfo();

    try {
      const url = new URL(location.origin + "/api/list");
      url.searchParams.set("q", q);
      url.searchParams.set("sort", sort);
      url.searchParams.set("offset", String(nextOffset));
      url.searchParams.set("limit", String(batchSize));

      const r = await fetch(url.toString(), { cache: "no-store" });
      if (!r.ok) throw new Error("api failed: " + r.status);
      const data = await r.json();

      for (const it of data.items) {
        listRoot.appendChild(renderItem(it));
      }

      nextOffset = data.nextOffset;
      done = !data.hasMore;
      updateInfo();
    } catch (e) {
      // 無限リトライを避けて停止（必要ならここで「再試行」UIを出す）
      done = true;
      moreInfo.textContent = "追加読み込みに失敗しました（通信/サーバ）。更新してください。";
    } finally {
      loading = false;
    }
  }

  updateInfo();
  
    // ===== Topへ戻るボタン =====
  const toTop = document.getElementById("toTop");

  function updateToTop() {
    // だいたい 600px 以上スクロールしたら表示
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    toTop.style.display = (y > 600) ? "block" : "none";
  }

  toTop.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, { passive: true });

  window.addEventListener("scroll", updateToTop, { passive: true });
  updateToTop();

  // 最下部到達の少し手前で先読みする
  const io = new IntersectionObserver((entries) => {
    if (entries.some(en => en.isIntersecting)) loadMore();
  }, { root: null, rootMargin: "800px 0px", threshold: 0 });

  io.observe(sentinel);
})();
</script>

</body>
</html>
  `);
});

app.get("/watch", (req, res) => {
  const f = (req.query.f || "").trim();
  if (!f) return res.status(400).type("text").send("bad request");

  // パストラバーサル対策
  if (f.includes("/") || f.includes("\\") || f.includes("..")) {
    return res.status(400).type("text").send("invalid filename");
  }

  const abs = path.join(MOVIE_DIR, f);
  if (!fs.existsSync(abs)) return res.status(404).type("text").send("not found");

  const src = `/media/movie/${encodeURIComponent(f)}`;
  const thumbUrl = findThumbUrl(f) || "";

  res.type("html").send(`
<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(f)}</title>
<link rel="stylesheet" href="/static/player.css">
</head>
<body>
<header class="topbar">
  <a class="back" href="/">← 一覧</a>
</header>

<div class="wrap" id="playerRoot" data-src="${src}" data-thumb="${thumbUrl}" data-title="${escapeHtml(
    f
  )}">
  <div class="player" id="playerBox">
    <video id="video" playsinline preload="metadata" autoplay></video>

    <div class="overlay" id="overlay">
      <div class="top-grad"></div>
      <div class="bottom-grad"></div>

      <div class="controls">
        <div class="seek">
          <div class="small" id="curTime">--:--</div>
          <input id="seek" type="range" min="0" max="1000" value="0">
          <div id="preview" class="preview hidden">
            <canvas id="previewCanvas"></canvas>
            <div id="previewTime" class="preview-time">--:--</div>
          </div>
          <div class="small" id="durTime">--:--</div>
        </div>

        <div class="row2">
          <div class="left">
            <button class="btn" id="btnPlay">▶︎/⏸</button>
            <button class="btn" id="btnLoop">↻</button>

            <button class="btn" id="btnMarkA">S</button>
            <button class="btn" id="btnMarkB">E</button>
            <button class="btn" id="btnAB" disabled>S↔E</button>

            <span class="chip" id="chipA">S: --</span>
            <span class="chip" id="chipB">E: --</span>
          </div>

          <div class="right">
            <button class="btn" id="btnShot">Shot</button>

            <label class="chip">
              <input id="vol" type="range" min="0" max="200" value="100">
              音量:
              <span id="volVal">100%</span>
            </label>

            <label class="chip">速度:
              <select id="speed" class="select">
                <option value="0.5">0.5x</option>
                <option value="0.75">0.75x</option>
                <option value="1" selected>1.0x</option>
                <option value="1.25">1.25x</option>
                <option value="1.5">1.5x</option>
                <option value="2">2.0x</option>
              </select>
            </label>

            <button class="btn" id="btnFs">⛶</button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <div class="hint">
    キー: Space=再生/停止, ←/→=5秒, S/E=区間, L=SEループ, S=スクショ, F=Fullscreen
  </div>
<div class="name">${escapeHtml(f)}</div>
  <div class="actions">
    <a class="dl" href="/download?f=${encodeURIComponent(f)}">⬇DL</a>
  </div>

  
</div>

<script src="/static/player.js"></script>
</body>
</html>
  `);
});

const { spawn } = require("child_process");

const MAX_CLIP_SEC = 60 * 60; // 1時間まで
const FFMPEG_BIN = process.env.FFMPEG_BIN || "ffmpeg";
const FFPROBE_BIN = process.env.FFPROBE_BIN || "ffprobe";

function clampNum(v, def, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

// ffprobeで「startSec以降の最初のキーフレーム時刻」を探す（なければnull）
// read_intervalsで走査範囲を絞るので重くなりにくい
function findNextKeyframeSec(absPath, startSec, scanWindowSec = 60) {
  return new Promise((resolve) => {
    const s = Math.max(0, Number(startSec) || 0);
    const w = Math.max(5, Math.min(600, Number(scanWindowSec) || 60)); // 5〜600秒
    const interval = `${s}%+${w}`;

    const args = [
      "-v", "error",
      "-select_streams", "v:0",
      "-read_intervals", interval,
      "-show_frames",
      "-show_entries", "frame=pkt_pts_time,key_frame",
      "-of", "csv=p=0",
      absPath,
    ];

    const p = spawn(FFPROBE_BIN, args, { stdio: ["ignore", "pipe", "ignore"] });

    let buf = "";
    p.stdout.on("data", (d) => (buf += d.toString("utf8")));

    p.on("error", () => resolve(null));

    p.on("close", (code) => {
      if (code !== 0) return resolve(null);

      // csv例: "12.345678,1" or "12.345678,0"
      const lines = buf.split(/\r?\n/);
      for (const line of lines) {
        if (!line) continue;
        const parts = line.split(",");
        if (parts.length < 2) continue;
        const t = Number(parts[0]);
        const k = Number(parts[1]);
        if (Number.isFinite(t) && k === 1) {
          resolve(t);
          return;
        }
      }
      resolve(null);
    });
  });
}

app.get("/download", async (req, res) => {
  const f = (req.query.f || "").trim();
  if (!f) return res.status(400).type("text").send("bad request");

  // パストラバーサル対策
  if (f.includes("/") || f.includes("\\") || f.includes("..")) {
    return res.status(400).type("text").send("invalid filename");
  }
  // 制御文字拒否（ヘッダ事故防止）
  if (/[\r\n\0]/.test(f)) {
    return res.status(400).type("text").send("invalid filename");
  }

  const abs = path.join(MOVIE_DIR, f);
  if (!fs.existsSync(abs)) return res.status(404).type("text").send("not found");

  // AB切り抜きパラメータ
  const aRaw = req.query.a;
  const bRaw = req.query.b;

  // mode:
  //  - enc (default): 正確にAから切る（黒無し）
  //  - copy: 速いがAは次キーフレームにスナップ（黒回避）。A〜次KFは捨てる
  const mode = ((req.query.mode || "enc") + "").toLowerCase();

  const hasAB = aRaw != null && bRaw != null && aRaw !== "" && bRaw !== "";
  if (!hasAB) {
    const safeName = path
      .basename(f)
      .replace(/[\r\n\t\0\v\f]/g, " ")
      .replace(/["\\]/g, "_")
      .slice(0, 180);

    return res.download(abs, safeName, (err) => {
      if (err && !res.headersSent) res.status(500).type("text").send("download failed");
    });
  }

  // 切り抜きDL
  let a = clampNum(aRaw, NaN, 0, 1e9);
  let b = clampNum(bRaw, NaN, 0, 1e9);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(a < b)) {
    return res.status(400).type("text").send("invalid a/b");
  }

  // 長すぎ防止
  if (b - a > MAX_CLIP_SEC) {
    return res.status(400).type("text").send("clip too long");
  }

  // copyの場合：先頭黒回避のため「Aを次キーフレームへスナップ」
  // これをしないと、非キーフレーム開始で黒い無効フレームが出るのが普通
  if (mode === "copy") {
    const kf = await findNextKeyframeSec(abs, a, 90); // 90秒だけ走査（適当に調整）
    if (Number.isFinite(kf) && kf < b) {
      a = kf;
    } else {
      // キーフレームが見つからない/範囲外なら、copyで出すと黒の可能性が高いのでencへフォールバック
      // （ここを400にしてもいいが、実運用はフォールバックが事故りにくい）
      // console.error("No keyframe in scan window; fallback to enc");
    }
  }

  const dur = b - a;
  if (!(dur > 0)) return res.status(400).type("text").send("invalid range");

  // 出力ファイル名
  const base = path.parse(f).name.replace(/[^\w\-\.]+/g, "_").slice(0, 80);
  const outName = `${base}_clip_${Math.floor(a * 1000)}-${Math.floor(b * 1000)}.mp4`;

  res.setHeader("Content-Type", "video/mp4");
  res.setHeader("Content-Disposition", `attachment; filename="${outName}"`);

  // ffmpeg args（-toではなく-tに統一）
  const useEnc = mode !== "copy"; // default enc

  const args = useEnc
    ? [
        "-hide_banner", "-loglevel", "error",
        "-ss", String(a),
        "-t", String(dur),
        "-i", abs,
        "-map", "0",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-c:a", "aac", "-b:a", "160k",
        "-movflags", "frag_keyframe+empty_moov+faststart",
        "-avoid_negative_ts", "make_zero",
        "-f", "mp4",
        "pipe:1",
      ]
    : [
        "-hide_banner", "-loglevel", "error",
        "-ss", String(a),
        "-t", String(dur),
        "-i", abs,
        "-map", "0",
        "-c", "copy",
        "-movflags", "frag_keyframe+empty_moov+faststart",
        "-avoid_negative_ts", "make_zero",
        "-f", "mp4",
        "pipe:1",
      ];

  const ff = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "pipe", "pipe"] });

  // クライアント切断で停止
  res.on("close", () => {
    try { ff.kill("SIGKILL"); } catch {}
  });

  ff.stderr.on("data", (d) => {
    // 必要ならログ
    // console.error("[ffmpeg]", d.toString());
  });

  ff.on("error", () => {
    if (!res.headersSent) res.status(500).type("text").send("ffmpeg spawn failed");
  });

  ff.on("exit", (code) => {
    if (code !== 0) {
      try { res.end(); } catch {}
    }
  });

  ff.stdout.pipe(res);
});


app.listen(PORT, "0.0.0.0", () => console.log(`Listening on ${PORT}`));

