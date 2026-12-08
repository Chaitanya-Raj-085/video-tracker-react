const { app, BrowserWindow, protocol, shell } = require("electron");
const { readFile } = require("node:fs/promises");
const path = require("node:path");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "tracker",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const contentTypes = {
  ".css": "text/css",
  ".html": "text/html",
  ".ico": "image/x-icon",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

function registerAppProtocol() {
  const distDirectory = path.resolve(__dirname, "..", "dist");

  protocol.handle("tracker", async (request) => {
    const url = new URL(request.url);
    if (url.hostname !== "app") return new Response("Not found", { status: 404 });

    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response("Bad request", { status: 400 });
    }

    const requestedPath = pathname === "/" ? "/index.html" : pathname;
    const filePath = path.resolve(distDirectory, `.${requestedPath}`);
    if (
      filePath !== distDirectory &&
      !filePath.startsWith(`${distDirectory}${path.sep}`)
    ) {
      return new Response("Not found", { status: 404 });
    }

    try {
      const body = await readFile(filePath);
      const contentType =
        contentTypes[path.extname(filePath).toLowerCase()] ||
        "application/octet-stream";
      return new Response(body, {
        headers: { "content-type": contentType },
      });
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "EISDIR")
        return new Response("Not found", { status: 404 });
      throw error;
    }
  });
}

function createWindow() {
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, "app.ico")
    : path.resolve(__dirname, "..", "public", "app.ico");
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 850,
    minHeight: 620,
    backgroundColor: "#090b0f",
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://"))
      shell.openExternal(url);
    return { action: "deny" };
  });
  window.loadURL("tracker://app/");
}

app.whenReady().then(() => {
  registerAppProtocol();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
