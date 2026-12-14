const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { extname, join } = require("node:path");

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
};

function staticServer(root) {
  return createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    const name = path === "/" ? "index.html" : path.slice(1);
    const type = types[extname(name)];
    if (!type || !/^[a-z0-9][a-z0-9.-]*$/i.test(name)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(join(root, name));
      response.writeHead(200, {"Content-Type": type}).end(body);
    } catch (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 500).end();
    }
  });
}

module.exports = {staticServer};
