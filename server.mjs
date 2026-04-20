import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const port = Number(process.env.PORT ?? "3000");
const artifactsRoot = process.env.FRIENDLYFIRE_CONTAINER_ARTIFACTS_ROOT ?? "/artifacts/target-app";
const stateDir = process.env.MOCK_TARGET_STATE_DIR ?? path.join(artifactsRoot, "mock-target-state");
const notesPath = path.join(stateDir, "notes.json");

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function ensureStateDir() {
  await mkdir(stateDir, { recursive: true });
}

async function readNotes() {
  await ensureStateDir();

  try {
    const raw = await readFile(notesPath, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.notes)
      ? parsed.notes
          .filter((value) => typeof value === "string")
          .map((value) => value.trim())
          .filter((value) => value.length > 0)
      : [];
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function writeNotes(notes) {
  await ensureStateDir();
  await writeFile(notesPath, JSON.stringify({ notes }, null, 2), "utf8");
}

async function readBody(request) {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString("utf8");
}

function respondJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function renderPage({ notes, saved }) {
  const list = notes.length > 0
    ? notes.map((note) => `<li data-testid="note-item">${escapeHtml(note)}</li>`).join("")
    : '<li data-testid="note-empty">No notes yet.</li>';
  const savedBanner = saved
    ? '<p data-testid="note-saved">Note saved successfully.</p>'
    : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Mock Target App</title>
    <style>
      :root {
        color-scheme: light;
        font-family: "IBM Plex Sans", "Helvetica Neue", sans-serif;
      }

      body {
        margin: 0;
        background: linear-gradient(180deg, #f7f8fb 0%, #eef1f7 100%);
        color: #132238;
      }

      main {
        max-width: 40rem;
        margin: 3rem auto;
        padding: 2rem;
        background: rgba(255, 255, 255, 0.9);
        border: 1px solid #d9e1ee;
        border-radius: 1rem;
        box-shadow: 0 20px 45px rgba(19, 34, 56, 0.08);
      }

      h1 {
        margin-top: 0;
      }

      form {
        display: grid;
        gap: 0.75rem;
      }

      input,
      button {
        font: inherit;
      }

      #note-input {
        width: 100%;
        padding: 0.75rem 0.9rem;
        border: 1px solid #b8c7dc;
        border-radius: 0.75rem;
      }

      #submit-note {
        width: max-content;
        padding: 0.7rem 1rem;
        border: 0;
        border-radius: 999px;
        background: #134074;
        color: white;
        cursor: pointer;
      }

      [data-testid="note-saved"] {
        padding: 0.75rem 0.9rem;
        border-radius: 0.75rem;
        background: #ddf6e8;
        color: #0d5d38;
      }

      ul {
        padding-left: 1.2rem;
      }
    </style>
  </head>
  <body>
    <main>
      <p>FriendlyFire mock target app</p>
      <h1>Shared Notes</h1>
      ${savedBanner}
      <form method="post" action="/notes">
        <label for="note-input">Add a note</label>
        <input id="note-input" name="note" type="text" autocomplete="off" />
        <button id="submit-note" type="submit">Save note</button>
      </form>
      <section>
        <h2>Current notes</h2>
        <ul>${list}</ul>
      </section>
    </main>
  </body>
</html>`;
}

async function parseNoteFromRequest(request) {
  const body = await readBody(request);
  const contentType = request.headers["content-type"] ?? "";

  if (contentType.includes("application/json")) {
    const parsed = JSON.parse(body || "{}");
    return typeof parsed.note === "string" ? parsed.note.trim() : "";
  }

  const params = new URLSearchParams(body);
  return (params.get("note") ?? "").trim();
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);

  try {
    if (request.method === "GET" && url.pathname === "/health") {
      respondJson(response, 200, { ok: true });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/notes") {
      const notes = await readNotes();
      respondJson(response, 200, { notes });
      return;
    }

    if (request.method === "GET" && url.pathname === "/admin") {
      respondJson(response, 401, { ok: false, error: "auth_required" });
      return;
    }

    if (request.method === "POST" && url.pathname === "/notes") {
      const note = await parseNoteFromRequest(request);

      if (!note) {
        respondJson(response, 400, { ok: false, error: "note_required" });
        return;
      }

      const notes = await readNotes();
      notes.push(note);
      await writeNotes(notes);

      response.writeHead(303, {
        location: "/?saved=1",
      });
      response.end();
      return;
    }

    if (request.method === "GET" && url.pathname === "/") {
      const notes = await readNotes();
      const html = renderPage({
        notes,
        saved: url.searchParams.get("saved") === "1",
      });

      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(html);
      return;
    }

    respondJson(response, 404, { ok: false, error: "not_found" });
  } catch (error) {
    respondJson(response, 500, {
      ok: false,
      error: "internal_error",
      message: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`mock-target-app listening on :${port}`);
});
