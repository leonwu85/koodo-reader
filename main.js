const {
  app,
  BrowserWindow,
  WebContentsView,
  Menu,
  ipcMain,
  dialog,
  powerSaveBlocker,
  nativeTheme,
  protocol,
  screen
} = require("electron");
const path = require("path");
const isDev = require("electron-is-dev");
const Store = require("electron-store");
const os = require("os");
const store = new Store();
const fs = require("fs");
const configDir = app.getPath("userData");
const dirPath = path.join(configDir, "uploads");
const packageJson = require("./package.json");
let mainWin;
let readerWindow;
let readerWindowList = []
let urlWindow;
let mainView;
//multi tab
// let mainViewList = []
let chatWindow;
let googlePickerView;
let dbConnection = {};
let syncUtilCache = {};
let pickerUtilCache = {};
let downloadRequest = null;
const singleInstance = app.requestSingleInstanceLock();
var filePath = null;
if (process.platform != "darwin" && process.argv.length >= 2) {
  filePath = process.argv[1];
}
store.set(
  "appVersion", packageJson.version,
);
store.set(
  "appPlatform", os.platform() + " " + os.release(),
);
const mainWinDisplayScale = store.get("mainWinDisplayScale") || 1
let options = {
  width: parseInt(store.get("mainWinWidth") || 1050) / mainWinDisplayScale,
  height: parseInt(store.get("mainWinHeight") || 660) / mainWinDisplayScale,
  x: parseInt(store.get("mainWinX")),
  y: parseInt(store.get("mainWinY")),
  backgroundColor: '#fff',
  webPreferences: {
    webSecurity: false,
    nodeIntegration: true,
    contextIsolation: false,
    nativeWindowOpen: true,
    nodeIntegrationInSubFrames: false,
    allowRunningInsecureContent: false,
    enableRemoteModule: true,
    sandbox: false,
  },
};
const Database = require("better-sqlite3");
if (os.platform() === 'linux') {
  options = Object.assign({}, options, {
    icon: path.join(__dirname, "./build/assets/icon.png"),
  });
}
// Single Instance Lock
if (!singleInstance) {
  app.quit();
} else {
  app.on("second-instance", (event, argv, workingDir) => {
    if (mainWin) {
      if (!mainWin.isVisible()) mainWin.show();
      mainWin.focus();
    }
  });
}
if (filePath) {
  // Make sure the directory exists
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
  fs.writeFileSync(
    path.join(dirPath, "log.json"),
    JSON.stringify({ filePath }),
    "utf-8"
  );
}
const getDBConnection = (dbName, storagePath, sqlStatement) => {
  if (!dbConnection[dbName]) {
    if (!fs.existsSync(path.join(storagePath, "config"))) {
      fs.mkdirSync(path.join(storagePath, "config"), { recursive: true });
    }
    dbConnection[dbName] = new Database(path.join(storagePath, "config", `${dbName}.db`), { verbose: console.log });
    dbConnection[dbName].pragma('journal_mode = WAL');
    dbConnection[dbName].exec(sqlStatement["createTableStatement"][dbName]);
  }
  return dbConnection[dbName];
}
const getSyncUtil = async (config, isUseCache = true) => {
  if (!isUseCache || !syncUtilCache[config.service]) {
    const { SyncUtil, TokenService, ConfigService, ThirdpartyRequest } = await import('./src/assets/lib/kookit-extra.min.mjs');
    let thirdpartyRequest = new ThirdpartyRequest(TokenService, ConfigService);

    syncUtilCache[config.service] = new SyncUtil(config.service, config, config.storagePath, thirdpartyRequest);
  }
  return syncUtilCache[config.service];
}
const removeSyncUtil = (config) => {
  delete syncUtilCache[config.service];
}
const getPickerUtil = async (config, isUseCache = true) => {
  if (!isUseCache || !pickerUtilCache[config.service]) {
    const { SyncUtil, TokenService, ThirdpartyRequest, ConfigService } = await import('./src/assets/lib/kookit-extra.min.mjs');
    let thirdpartyRequest = new ThirdpartyRequest(TokenService, ConfigService);

    pickerUtilCache[config.service] = new SyncUtil(config.service, config, config.storagePath, thirdpartyRequest);
  }
  return pickerUtilCache[config.service];
}
const removePickerUtil = (config) => {
  if (pickerUtilCache[config.service]) {
    pickerUtilCache[config.service] = null;
  }
}
// Simple encryption function
const encrypt = (text, key) => {
  let result = "";
  for (let i = 0; i < text.length; i++) {
    const charCode = text.charCodeAt(i) ^ key.charCodeAt(i % key.length);
    result += String.fromCharCode(charCode);
  }
  return Buffer.from(result).toString("base64");
}

// Simple decryption function
const decrypt = (encryptedText, key) => {
  const buff = Buffer.from(encryptedText, "base64").toString();
  let result = "";
  for (let i = 0; i < buff.length; i++) {
    const charCode = buff.charCodeAt(i) ^ key.charCodeAt(i % key.length);
    result += String.fromCharCode(charCode);
  }
  return result;
}
// Helper to check if two rectangles intersect (for partial visibility)
const rectanglesIntersect = (rect1, rect2) => {
  return !(
    rect1.x + rect1.width <= rect2.x ||
    rect1.y + rect1.height <= rect2.y ||
    rect1.x >= rect2.x + rect2.width ||
    rect1.y >= rect2.y + rect2.height
  );
}

// Check if the window is at least partially visible on any display
const isWindowPartiallyVisible = (bounds) => {
  const displays = screen.getAllDisplays();
  for (const display of displays) {
    if (rectanglesIntersect(bounds, display.workArea)) {
      return true;
    }
  }
  return false;
}
const createMainWin = () => {
  const isMainWindVisible = isWindowPartiallyVisible({
    width: parseInt(store.get("mainWinWidth") || 1050) / mainWinDisplayScale,
    height: parseInt(store.get("mainWinHeight") || 660) / mainWinDisplayScale,
    x: parseInt(store.get("mainWinX")),
    y: parseInt(store.get("mainWinY")),
  });
  if (!isMainWindVisible) {
    delete options.x
    delete options.y
  }
  mainWin = new BrowserWindow(options);
  if (store.get("isAlwaysOnTop") === "yes") {
    mainWin.setAlwaysOnTop(true);
  }
  if (store.get("isAutoMaximizeWin") === "yes") {
    mainWin.maximize();
  }

  if (!isDev) {
    Menu.setApplicationMenu(null);
  }

  const urlLocation = isDev
    ? "http://localhost:3000"
    : `file://${path.join(__dirname, "./build/index.html")}`;
  mainWin.loadURL(urlLocation);

  mainWin.on("close", () => {
    if (mainWin && !mainWin.isDestroyed()) {
      let bounds = mainWin.getBounds();
      const currentDisplay = screen.getDisplayMatching(bounds);
      const primaryDisplay = screen.getPrimaryDisplay();
      if (bounds.width > 0 && bounds.height > 0) {
        store.set({
          mainWinWidth: bounds.width,
          mainWinHeight: bounds.height,
          mainWinX: mainWin.isMaximized() ? 0 : bounds.x,
          mainWinY: mainWin.isMaximized() ? 0 : bounds.y,
          mainWinDisplayScale: currentDisplay.scaleFactor / primaryDisplay.scaleFactor,
        });
      }
    }
    mainWin = null;
  });
  mainWin.on("resize", () => {
    if (mainView) {
      if (!mainWin) return
      let { width, height } = mainWin.getContentBounds()
      mainView.setBounds({ x: 0, y: 0, width: width, height: height })
    }
  });
  mainWin.on("maximize", () => {
    if (mainView) {
      let { width, height } = mainWin.getContentBounds()
      mainView.setBounds({ x: 0, y: 0, width: width, height: height })
    }
  });
  mainWin.on("unmaximize", () => {
    if (mainView) {
      let { width, height } = mainWin.getContentBounds()
      mainView.setBounds({ x: 0, y: 0, width: width, height: height })
    }
  });
  //cancel-download-app
  ipcMain.handle('cancel-download-app', (event, arg) => {
    // Implement cancellation logic here
    // Note: In this example, we are not keeping a reference to the request,
    // so we cannot actually abort it. This is a placeholder for demonstration.
    if (downloadRequest) {
      downloadRequest.abort();
      downloadRequest = null;
    }
    event.returnValue = 'cancelled';
  });
  ipcMain.handle('update-win-app', (event, config) => {
    let fileName = `koodo-reader-installer.exe`;
    let supportedArchs = ['x64', 'ia32', 'arm64'];
    //get system arch
    let arch = os.arch();
    if (!supportedArchs.includes(arch)) {
      return;
    }

    let url = `https://dl.koodoreader.com/v${config.version}/Koodo-Reader-${config.version}-${arch}.exe`;
    const https = require("https");
    const { spawn } = require("child_process");
    const file = fs.createWriteStream(path.join(app.getPath('temp'), fileName));
    downloadRequest = https.get(url, (res) => {
      const totalSize = parseInt(res.headers['content-length'], 10);
      let downloadedSize = 0;
      res.on('data', (chunk) => {
        downloadedSize += chunk.length;
        const progress = ((downloadedSize / totalSize) * 100).toFixed(2);
        const downloadedMB = (downloadedSize / 1024 / 1024).toFixed(2);
        const totalMB = (totalSize / 1024 / 1024).toFixed(2);
        mainWin.webContents.send('download-app-progress', { progress, downloadedMB, totalMB });
      });

      res.pipe(file);
      file.on('finish', () => {
        console.log('\n下载完成！');
        file.close();


        let updateExePath = path.join(app.getPath('temp'), fileName);
        if (!fs.existsSync(updateExePath)) {
          console.error('更新包不存在:', updateExePath);
          return;
        }
        // 验证文件可执行性
        try {
          fs.accessSync(updateExePath, fs.constants.X_OK);
          console.info('更新包可执行性验证通过');
        } catch (err) {
          console.error('更新包不可执行:', err.message);
          return;
        }
        try {
          // 使用 spawn 执行非静默安装
          const child = spawn(updateExePath, [], {
            stdio: ['ignore', 'pipe', 'pipe'], // 捕获 stdout 和 stderr 以便调试
            detached: true,                    // 独立进程
            shell: true,                      // 确保 UAC 提示
            windowsHide: false                // 确保窗口可见
          });

          setTimeout(() => {
            app.quit();
          }, 1000);
          child.unref();
        } catch (err) {
          console.error(`spawn 执行异常: ${err.message}`);
        }
      });
    });
  });
  ipcMain.handle("open-book", (event, config) => {
    let { url, isMergeWord, isAutoFullscreen, isPreventSleep } = config;
    options.webPreferences.nodeIntegrationInSubFrames = true;
    if (isMergeWord) {
      delete options.backgroundColor
    }
    store.set({
      url,
      isMergeWord: isMergeWord || "no",
      isAutoFullscreen: isAutoFullscreen || "no",
      isPreventSleep: isPreventSleep || "no",
    });
    let id;
    if (isPreventSleep === "yes") {
      id = powerSaveBlocker.start("prevent-display-sleep");
      console.log(powerSaveBlocker.isStarted(id));
    }


    if (isAutoFullscreen === "yes") {
      if (readerWindow) {
        readerWindowList.push(readerWindow)
      }
      readerWindow = new BrowserWindow(options);
      readerWindow.loadURL(url);
      readerWindow.maximize();
    } else {
      if (readerWindow) {
        readerWindowList.push(readerWindow)
      }
      const scaleRatio = store.get("windowDisplayScale") || 1
      const isWindowVisible = isWindowPartiallyVisible({
        x: parseInt(store.get("windowX")),
        y: parseInt(store.get("windowY")),
        width: parseInt(store.get("windowWidth") || 1050) / scaleRatio,
        height: parseInt(store.get("windowHeight") || 660) / scaleRatio,
      });
      readerWindow = new BrowserWindow({
        ...options,
        width: parseInt(store.get("windowWidth") || 1050) / scaleRatio,
        height: parseInt(store.get("windowHeight") || 660) / scaleRatio,
        x: isWindowVisible ? parseInt(store.get("windowX")) : undefined,
        y: isWindowVisible ? parseInt(store.get("windowY")) : undefined,
        frame: isMergeWord === "yes" ? false : true,
        hasShadow: isMergeWord === "yes" ? false : true,
        transparent: isMergeWord === "yes" ? true : false,
      });
      readerWindow.loadURL(url);
      // readerWindow.webContents.openDevTools();
    }
    if (store.get("isAlwaysOnTop") === "yes") {
      readerWindow.setAlwaysOnTop(true);
    }
    readerWindow.on("close", (event) => {
      if (readerWindow && !readerWindow.isDestroyed()) {
        let bounds = readerWindow.getBounds();
        const currentDisplay = screen.getDisplayMatching(bounds);
        const primaryDisplay = screen.getPrimaryDisplay();
        if (bounds.width > 0 && bounds.height > 0) {
          store.set({
            windowWidth: bounds.width,
            windowHeight: bounds.height,
            windowX: readerWindow.isMaximized() && currentDisplay.id === primaryDisplay.id ? 0 : bounds.x,
            windowY: readerWindow.isMaximized() && currentDisplay.id === primaryDisplay.id ? 0 : (bounds.y < 0 ? 0 : bounds.y),
            windowDisplayScale: currentDisplay.scaleFactor / primaryDisplay.scaleFactor,
          });
        }
      }
      if (isPreventSleep && !readerWindow.isDestroyed()) {
        id && powerSaveBlocker.stop(id);
      }
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('reading-finished', {});
      }

    });


    event.returnValue = "success";
  });
  ipcMain.handle("generate-tts", async (event, voiceConfig) => {
    let { text, speed, plugin, config } = voiceConfig;
    // inject pluginKey into config so the plugin can fetch token securely
    if (!config) config = {};
    config.pluginKey = plugin.key;
    // ensure region is passed through (use plugin.config if renderer didn't provide it)
    if ((!config.region || typeof config.region !== 'string' || config.region.trim() === '') && plugin && plugin.config && plugin.config.region) {
      config.region = plugin.config.region;
    }
    // ensure tokenKey is passed through from plugin.config
    if (!config.tokenKey && plugin && plugin.config && plugin.config.tokenKey) {
      config.tokenKey = plugin.config.tokenKey;
    }
    try { console.info('generate-tts config after enrichment:', { pluginKey: plugin && plugin.key, region: config.region, voiceName: config.voiceName || config.voice, tokenKey: config.tokenKey }); } catch (e) {}
    
    // For azure-tts-custom or official-azure-tts-plugin, use the global azure functions directly
    // This ensures consistent behavior and proper token handling
    if (plugin && (plugin.key === 'azure-tts-custom' || plugin.key === 'official-azure-tts-plugin')) {
      try {
        console.info('generate-tts using global.azureGetAudioPath for', plugin.key);
        const audioPath = await global.azureGetAudioPath(text, speed, dirPath, config);
        console.info('generate-tts azureGetAudioPath returned:', audioPath);
        return audioPath;
      } catch (err) {
        console.error('generate-tts azureGetAudioPath error:', err);
        throw err;
      }
    }
    
    let voiceFunc = plugin.script || "";
    try {
      // log plugin/request context
      try {
        console.info('generate-tts invoked', { pluginKey: plugin && plugin.key, region: config.region, voiceName: config.voiceName || config.voice, textLen: (text || '').length });
      } catch(e) {}
      // sanitize plugin script string, replace ${config.region} placeholders with actual region
      let regionToReplace = (config && config.region) || "";
      if (regionToReplace && typeof regionToReplace === 'string') {
        if (regionToReplace.indexOf('${') !== -1) {
          regionToReplace = '';
        }
      }
      let scriptToEval = voiceFunc.replace(/\$\{config\.region\}/g, regionToReplace);
      // eslint-disable-next-line no-eval
      eval(scriptToEval);
    } catch (err) {
      console.error('Error eval plugin script in generate-tts:', err);
    }
    try {
      console.info('generate-tts executing getAudioPath', plugin && plugin.key, config && config.region, config && config.voiceName);
    } catch (e) {}
    return global.getAudioPath(text, speed, dirPath, config);

  });

  ipcMain.handle("get-tts-voices", async (event, plugin, config) => {
    try {
      if (!config) config = {};
      config.pluginKey = plugin.key;
      // ensure tokenKey is passed through from plugin.config
      if (!config.tokenKey && plugin && plugin.config && plugin.config.tokenKey) {
        config.tokenKey = plugin.config.tokenKey;
      }
      
      // For azure-tts-custom or official-azure-tts-plugin, use the global azure functions directly
      if (plugin && (plugin.key === 'azure-tts-custom' || plugin.key === 'official-azure-tts-plugin')) {
        try {
          console.info('get-tts-voices using global.azureGetTTSVoices for', plugin.key);
          return await global.azureGetTTSVoices(config);
        } catch (err) {
          console.error('get-tts-voices azureGetTTSVoices error:', err);
          return [];
        }
      }
      
      let voiceFunc = plugin.script || "";
      try {
        // replace ${config.region} in script with config.region value if provided
        let regionToReplace = (config && config.region) || "";
        if (regionToReplace && typeof regionToReplace === 'string') {
          if (regionToReplace.indexOf('${') !== -1) {
            regionToReplace = '';
          }
        }
        let scriptToEval = voiceFunc.replace(/\$\{config\.region\}/g, regionToReplace);
        // eslint-disable-next-line no-eval
        eval(scriptToEval);
      } catch (err) {
        console.error('Error eval plugin script in get-tts-voices:', err);
      }
      if (typeof global.getTTSVoice === "function") {
        return await global.getTTSVoice(config);
      }
      return [];
    } catch (err) {
      console.error("get-tts-voices error:", err);
      return [];
    }
  });
  ipcMain.handle("cloud-upload", async (event, config) => {
    let syncUtil = await getSyncUtil(config, config.isUseCache);
    let result = await syncUtil.uploadFile(config.fileName, config.fileName, config.type);
    return result;
  });

  ipcMain.handle("cloud-download", async (event, config) => {
    let syncUtil = await getSyncUtil(config);
    let result = await syncUtil.downloadFile(config.fileName, (config.isTemp ? "temp-" : "") + config.fileName, config.type);
    return result;
  });
  ipcMain.handle("cloud-progress", async (event, config) => {
    let syncUtil = await getSyncUtil(config);
    let result = syncUtil.getDownloadedSize();
    return result;
  });
  ipcMain.handle("picker-download", async (event, config) => {
    let pickerUtil = await getPickerUtil(config);
    let result = await pickerUtil.remote.downloadFile(config.sourcePath, config.destPath);
    return result;
  });
  ipcMain.handle("picker-progress", async (event, config) => {
    let pickerUtil = await getPickerUtil(config);
    let result = await pickerUtil.getDownloadedSize();
    return result;
  });
  ipcMain.handle("cloud-reset", async (event, config) => {
    let syncUtil = await getSyncUtil(config);
    let result = syncUtil.resetCounters();
    return result;
  });
  ipcMain.handle("cloud-stats", async (event, config) => {
    let syncUtil = await getSyncUtil(config);
    let result = syncUtil.getStats();
    return result;
  });
  ipcMain.handle("cloud-delete", async (event, config) => {
    try {
      let syncUtil = await getSyncUtil(config, config.isUseCache);
      let result = await syncUtil.deleteFile(config.fileName, config.type);
      return result;
    } catch (error) {
      console.error("Error deleting file:", error);
    }
    return false;

  });

  ipcMain.handle("cloud-list", async (event, config) => {
    let syncUtil = await getSyncUtil(config);
    let result = await syncUtil.listFiles(config.type);
    return result;
  });
  ipcMain.handle("picker-list", async (event, config) => {
    let pickerUtil = await getPickerUtil(config);
    let result = await pickerUtil.listFileInfos(config.currentPath);
    return result;
  });
  ipcMain.handle("cloud-exist", async (event, config) => {
    let syncUtil = await getSyncUtil(config);
    let result = await syncUtil.isExist(config.fileName, config.type);
    return result;
  });
  ipcMain.handle("cloud-close", async (event, config) => {
    removeSyncUtil(config);
    return "pong";
  });

  ipcMain.handle("clear-tts", async (event, config) => {
    if (!fs.existsSync(path.join(dirPath, "tts"))) {
      return "pong";
    } else {
      const fsExtra = require("fs-extra");
      try {
        await fsExtra.remove(path.join(dirPath, "tts"));
        await fsExtra.mkdir(path.join(dirPath, "tts"));
        return "pong";
      } catch (err) {
        console.error(err);
        return "pong";
      }
    }
  });
  ipcMain.handle("select-path", async (event) => {
    var path = await dialog.showOpenDialog({
      properties: ["openDirectory"],
    });
    return path.filePaths[0];
  });
  ipcMain.handle("encrypt-data", async (event, config) => {
    const { TokenService } = await import('./src/assets/lib/kookit-extra.min.mjs');
    let fingerprint = await TokenService.getFingerprint();
    let encrypted = encrypt(config.token, fingerprint);
    store.set("encryptedToken", encrypted);
    return "pong";
  });
  ipcMain.handle("decrypt-data", async (event) => {
    let encrypted = store.get("encryptedToken");
    if (!encrypted) return "";
    const { TokenService } = await import('./src/assets/lib/kookit-extra.min.mjs');
    let fingerprint = await TokenService.getFingerprint();
    let decrypted = decrypt(encrypted, fingerprint);
    if (decrypted.startsWith("{") && decrypted.endsWith("}")) {
      return decrypted
    } else {
      const { safeStorage } = require("electron")
      decrypted = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
      let newEncrypted = encrypt(decrypted, fingerprint);
      store.set("encryptedToken", newEncrypted);
      return decrypted;
    }

  });

  ipcMain.handle("get-plugin-token", async (event, tokenKey) => {
    try {
      let encrypted = store.get("encryptedToken");
      if (!encrypted) return "";
      const { TokenService } = await import('./src/assets/lib/kookit-extra.min.mjs');
      let fingerprint = await TokenService.getFingerprint();
      let decrypted = decrypt(encrypted, fingerprint);
      if (!(decrypted.startsWith("{") && decrypted.endsWith("}"))) {
        const { safeStorage } = require("electron")
        decrypted = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
        let newEncrypted = encrypt(decrypted, fingerprint);
        store.set("encryptedToken", newEncrypted);
      }
      let tokens = JSON.parse(decrypted || "{}");
      return tokens[tokenKey] || "";
    } catch (err) {
      console.error('get-plugin-token error:', err);
      return "";
    }
  });

  // Expose a helper for plugin scripts running in main process
  global.getPluginToken = async (tokenKey) => {
    try {
      let encrypted = store.get("encryptedToken");
      if (!encrypted) return "";
      const { TokenService } = await import('./src/assets/lib/kookit-extra.min.mjs');
      let fingerprint = await TokenService.getFingerprint();
      let decrypted = decrypt(encrypted, fingerprint);
      if (!(decrypted.startsWith("{") && decrypted.endsWith("}"))) {
        const { safeStorage } = require("electron")
        decrypted = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
        let newEncrypted = encrypt(decrypted, fingerprint);
        store.set("encryptedToken", newEncrypted);
      }
      let tokens = JSON.parse(decrypted || "{}");
      return tokens[tokenKey] || "";
    } catch (err) {
      console.error('getPluginToken error:', err);
      return "";
    }
  };
  // Azure TTS helper functions exposed to plugin scripts
  global.azureGetTTSVoices = async (config) => {
    try {
      let region = (config && config.region) || "eastus";
      if (typeof region !== "string") region = "eastus";
      region = region.trim();
      if (!region || region.indexOf("${") !== -1 || region.indexOf("}") !== -1) {
        // avoid cases like ${config.region} being passed through
        region = "eastus";
      }
      const tokenKey = (config && config.tokenKey) || null;
      let apiKey = (config && config.apiKey) || "";
      if (!apiKey && tokenKey && global.getPluginToken) {
        apiKey = await global.getPluginToken(tokenKey);
      }
      if (!apiKey) return [];
      const https = require("https");
      const url = `${region}.tts.speech.microsoft.com`;
      console.log(`azureGetTTSVoices: region=${region} host=${url}`);
      const options = {
        hostname: url,
        path: "/cognitiveservices/voices/list",
        method: "GET",
        headers: {
          "Ocp-Apim-Subscription-Key": apiKey,
        },
      };
      return await new Promise((resolve, reject) => {
        const req = https.request(options, (res) => {
          let data = "";
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => {
            try {
              const json = JSON.parse(data);
              const voices = (json || []).map((v) => ({
                name: v.ShortName || v.Name || v.voiceName,
                displayName: v.LocalName || v.DisplayName || v.Name,
                display: v.LocalName || v.DisplayName || v.Name,
                locale: v.Locale || v.locale || v.Language,
                // Preserve original fields for voice matching in azureGetAudioPath
                ShortName: v.ShortName,
                Name: v.Name,
                Locale: v.Locale,
                LocalName: v.LocalName,
              }));
              resolve(voices);
            } catch (err) {
              console.error("azureGetTTSVoices parse err", err);
              resolve([]);
            }
          });
        });
        req.on("error", (e) => {
          console.error("azureGetTTSVoices request error:", e);
          reject(e);
        });
        req.end();
        });
      } catch (err) {
      console.error("azureGetTTSVoices error:", err);
      return [];
    }
  };

  global.azureGetAudioPath = async (text, speed, dirPath, config) => {
    try {
      let region = (config && config.region) || "eastus";
      if (typeof region !== "string") region = "eastus";
      region = region.trim();
      if (!region || region.indexOf("${") !== -1 || region.indexOf("}") !== -1) {
        region = "eastus";
      }
      const tokenKey = (config && config.tokenKey) || null;
      const voiceName = (config && (config.voiceName || config.voice)) || "zh-CN-YunxiNeural";
      let apiKey = (config && config.apiKey) || "";
      if (!apiKey && tokenKey && global.getPluginToken) {
        apiKey = await global.getPluginToken(tokenKey);
      }
      if (!apiKey) throw new Error("Azure TTS API error: missing apiKey");

      // validate voice is available in target region, try to find suitable voice name and locale
      let availableVoices = [];
      let targetVoiceLocale = "zh-CN";
      let finalVoiceName = voiceName;
      try {
        const available = await global.azureGetTTSVoices(config);
        availableVoices = Array.isArray(available) ? available : [];
        if (availableVoices.length > 0) {
          // exact match first
          let found = availableVoices.find(v => {
            const candidates = [v.ShortName, v.Name, v.name, v.voiceName].filter(Boolean).map(x => x.toLowerCase());
            return candidates.includes((voiceName || '').toLowerCase());
          });
          // try matching by display name or partial token
          if (!found) {
            found = availableVoices.find(v => {
              const lowerDisplay = ((v.displayName || v.display || v.LocalName || v.Name || v.name || v.voiceName) || '').toLowerCase();
              if (!lowerDisplay) return false;
              return (voiceName && lowerDisplay.includes((voiceName || '').toLowerCase()));
            });
          }
          if (!found) {
            const lastToken = (voiceName || '').split('-').pop();
            if (lastToken) {
              found = availableVoices.find(v => ((v.ShortName || v.Name || v.name || v.voiceName) || '').toLowerCase().includes(lastToken.toLowerCase()));
            }
          }
          if (!found) {
            const availableNames = availableVoices.map(v => v.ShortName || v.Name || v.name || v.voiceName).filter(Boolean).slice(0, 10);
            throw new Error(`Azure TTS API error: voice ${voiceName || "<empty>"} is not available in region ${region}. Sample available voices: ${availableNames.join(', ')} (total ${availableVoices.length}).`);
          }
          // set the final voice name and locale
          finalVoiceName = (found.ShortName || found.Name || found.name || found.voiceName || finalVoiceName);
          targetVoiceLocale = (found.Locale || found.locale || found.Language || found.language || 'zh-CN');
        } else {
          console.warn('azureGetTTSVoices returned empty list for region', region);
        }
      } catch (err) {
        console.warn('azureGetTTSVoices check failed', err);
      }

      const https = require("https");
      const fs = require("fs");
      const path = require("path");
      const ttsDir = path.join(dirPath, "tts");
      if (!fs.existsSync(ttsDir)) {
        fs.mkdirSync(ttsDir, { recursive: true });
      }

      // function to escape XML special chars in ssml text
      const escapeXml = (str) => {
        if (typeof str !== 'string') return '';
        return str.replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&apos;');
      };

      // speed here is passed from TTSUtil as a percentage offset: (speed-1)*100
      // e.g., 0 -> normal (0%), 20 -> faster (20%)
      const rate = `${Math.round(speed || 0)}%`;

      const escapedText = escapeXml(text);
      const options = {
        hostname: `${region}.tts.speech.microsoft.com`,
        path: "/cognitiveservices/v1",
        method: "POST",
        headers: {
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "audio-16khz-32kbitrate-mono-mp3",
          "Ocp-Apim-Subscription-Key": apiKey,
          "User-Agent": "Koodo-Reader",
        },
      };
      // Debug log: region, voiceName, and SSML snippet (truncated)
      try {
        console.info(`azureGetAudioPath request: region=${region}, requestedVoice=${voiceName}, usingVoice=${finalVoiceName}, sampleText=${escapedText.slice(0, 128)}`);
        console.debug('azureGetAudioPath request headers:', options.headers);
      } catch (e) {
        console.error('azureGetAudioPath logging failed', e);
      }
      const filename = `azure-tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`;
      const filepath = require("path").join(ttsDir, filename);

      // helper to perform a TTS HTTP request with a given voice and return the filepath
      const doTTSRequest = (voiceToUse) => {
        return new Promise((resolve, reject) => {
          const ssmlForVoice = `<speak version=\"1.0\" xml:lang=\"${targetVoiceLocale || 'zh-CN'}\"><voice name=\"${voiceToUse}\"><prosody rate=\"${rate}\">${escapedText}</prosody></voice></speak>`;
          console.info('azureGetAudioPath SSML:', ssmlForVoice);
          const req = https.request(options, (res) => {
            if (res.statusCode !== 200) {
              // For error responses, collect data as string
              let errorData = "";
              res.on("data", (d) => (errorData += d));
              res.on("end", () => {
                try {
                  console.debug('azureGetAudioPath raw response body:', errorData);
                  const parsed = errorData ? JSON.parse(errorData) : errorData;
                  const errMsg = (parsed && parsed.error && parsed.error.message) ? parsed.error.message : (errorData || `Status ${res.statusCode}`);
                  console.error("Azure TTS error:", res.statusCode, errMsg);
                  reject({ status: res.statusCode, message: errMsg, raw: errorData });
                } catch (parseErr) {
                  console.error("azureGetAudioPath parse err", parseErr, errorData);
                  reject({ status: res.statusCode, message: errorData || `Status ${res.statusCode}`, raw: errorData });
                }
              });
              return;
            }
            // For success, pipe binary audio data directly to file
            console.info('azureGetAudioPath response status:', res.statusCode, 'writing to:', filepath);
            const fs = require("fs");
            const fileStream = fs.createWriteStream(filepath, { flags: "w" });
            res.pipe(fileStream);
            fileStream.on("finish", () => {
              fileStream.close();
              // Check file size
              try {
                const stats = fs.statSync(filepath);
                console.info('azureGetAudioPath file written successfully, size:', stats.size, 'bytes, path:', filepath);
              } catch (e) {
                console.error('azureGetAudioPath stat error:', e);
              }
              resolve(filepath);
            });
            fileStream.on("error", (err) => {
              console.error('azureGetAudioPath fileStream error:', err);
              fs.unlink(filepath, () => {});
              reject({ status: 0, message: String(err) });
            });
          });
          req.on("error", (err) => {
            console.error("azureGetAudioPath request error:", err);
            reject({ status: 0, message: String(err) });
          });
          try { req.write(ssmlForVoice); } catch(e) { console.error('write ssml fail', e); }
          req.end();
        });
      };

      // we will try the finalVoiceName first; on a 400 we may retry with a fallback voice
      let triedFallback = false;
      const fallbackVoice = (availableVoices && availableVoices.length > 0) ? (availableVoices[0].ShortName || availableVoices[0].Name || availableVoices[0].name || availableVoices[0].voiceName) : null;
      try {
        // debug log
        console.info(`azureGetAudioPath using voice ${finalVoiceName}, locale ${targetVoiceLocale}`);
        let result = await doTTSRequest(finalVoiceName);
        return result;
      } catch (errInfo) {
        if (errInfo && errInfo.status === 400 && !triedFallback && fallbackVoice && fallbackVoice !== finalVoiceName) {
          triedFallback = true;
          console.warn('azureGetAudioPath first attempt 400; trying fallback voice', fallbackVoice);
          try {
            let fallbackResult = await doTTSRequest(fallbackVoice);
            return fallbackResult;
          } catch (errFallback) {
            // fall through to original error handling
            errInfo = errFallback || errInfo;
          }
        }
        // rethrow to outer handler
        throw new Error(`Azure TTS API error: ${errInfo && errInfo.status ? errInfo.status : 'unknown'} ${errInfo && errInfo.message ? errInfo.message : ''}`);
      }
    } catch (err) {
      console.error("azureGetAudioPath error:", err);
      throw err;
    }
  };
  ipcMain.handle("get-mac", async (event, config) => {
    const { machineIdSync } = require('node-machine-id');
    return machineIdSync();
  });
  ipcMain.handle("get-store-value", async (event, config) => {
    return store.get(config.key);
  });

  ipcMain.handle("reset-reader-position", async (event) => {
    store.delete("windowX");
    store.delete("windowY");
    return "success"

  });
  ipcMain.handle("reset-main-position", async (event) => {
    store.delete("mainWinX");
    store.delete("mainWinY");
    app.relaunch()
    app.exit()
    return "success"

  });

  ipcMain.handle("select-file", async (event, config) => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Zip Files', extensions: ['zip'] }]
    });

    if (result.canceled) {
      return "";
    } else {
      const filePath = result.filePaths[0];
      return filePath;
    }
  });

  ipcMain.handle("select-book", async (event, config) => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [{
        name: 'Books', extensions: ["epub", "pdf", "txt", "mobi", "azw3", "azw", "htm", "html", "xml", "xhtml", "mhtml", "docx", "md", "fb2", "cbz", "cbt", "cbr", "cb7",]
      }]
    });

    if (result.canceled) {
      console.log('User canceled the file selection');
      return [];
    } else {
      const filePaths = result.filePaths;
      console.log('Selected file path:', filePaths);
      return filePaths;
    }
  });
  ipcMain.handle("database-command", async (event, config) => {
    const { SqlStatement } = await import('./src/assets/lib/kookit-extra.min.mjs');
    let { statement, statementType, executeType, dbName, data, storagePath } = config;
    let db = getDBConnection(dbName, storagePath, SqlStatement.sqlStatement);
    let sql = ""
    if (statementType === "string") {
      sql = SqlStatement.sqlStatement[statement][dbName];
    } else if (statementType === "function") {
      sql = SqlStatement.sqlStatement[statement][dbName](data);
    }
    const row = db.prepare(sql);
    let result;
    if (data) {
      if (statement.startsWith("save") || statement.startsWith("update")) {
        data = SqlStatement.jsonToSqlite[dbName](data)
      }
      result = row[executeType](data);
    } else {
      result = row[executeType]();
    }
    if (executeType === 'all') {
      return result.map(item => SqlStatement.sqliteToJson[dbName](item));
    } else if (executeType === 'get') {
      return SqlStatement.sqliteToJson[dbName](result);
    } else {
      return result;
    }
  });
  ipcMain.handle("close-database", async (event, config) => {
    const { SqlStatement } = await import('./src/assets/lib/kookit-extra.min.mjs');
    let { dbName, storagePath } = config;
    let db = getDBConnection(dbName, storagePath, SqlStatement.sqlStatement);
    delete dbConnection[dbName];
    db.close();
  });
  ipcMain.handle("set-always-on-top", async (event, config) => {
    store.set("isAlwaysOnTop", config.isAlwaysOnTop);
    if (mainWin && !mainWin.isDestroyed()) {
      if (config.isAlwaysOnTop === "yes") {
        mainWin.setAlwaysOnTop(true);
      } else {
        mainWin.setAlwaysOnTop(false);
      }

    }
    if (readerWindow && !readerWindow.isDestroyed()) {
      if (config.isAlwaysOnTop === "yes") {
        readerWindow.setAlwaysOnTop(true);
      } else {
        readerWindow.setAlwaysOnTop(false);
      }
    }
    return "pong";
  })
  ipcMain.handle("set-auto-maximize", async (event, config) => {
    store.set("isAutoMaximizeWin", config.isAutoMaximizeWin);
    if (mainWin && !mainWin.isDestroyed()) {
      if (config.isAutoMaximizeWin === "yes") {
        mainWin.maximize();
      } else {
        mainWin.unmaximize();
      }

    }
    if (readerWindow && !readerWindow.isDestroyed()) {
      if (config.isAlwaysOnTop === "yes") {
        readerWindow.setAlwaysOnTop(true);
      } else {
        readerWindow.setAlwaysOnTop(false);
      }
    }
    return "pong";
  })
  ipcMain.handle("toggle-auto-launch", async (event, config) => {
    app.setLoginItemSettings({
      openAtLogin: config.isAutoLaunch === "yes"
    })
    return "pong";
  })
  ipcMain.handle("open-explorer-folder", async (event, config) => {
    const { shell } = require("electron");
    if (config.isFolder) {
      shell.openPath(config.path);
    } else {
      shell.showItemInFolder(config.path);
    }

    return "pong";
  })

  ipcMain.on("user-data", (event, arg) => {
    event.returnValue = dirPath;
  });
  ipcMain.handle("hide-reader", (event, arg) => {
    if (!readerWindow.isDestroyed() && readerWindow && readerWindow.isFocused()) {
      readerWindow.minimize();
      event.returnvalue = true;
    } else if (mainWin && mainWin.isFocused()) {
      mainWin.minimize();
      event.returnvalue = true;
    } else {
      event.returnvalue = false;
    }
  });
  ipcMain.handle("open-console", (event, arg) => {
    mainWin.webContents.openDevTools();
    event.returnvalue = true;
  });
  ipcMain.handle("reload-reader", (event, arg) => {
    if (readerWindowList.length > 0) {
      readerWindowList.forEach(win => {
        if (win && !win.isDestroyed() && win.webContents.getURL().indexOf(arg.bookKey) > -1) {
          win.reload();
        }
      })
    }
    if (readerWindow && !readerWindow.isDestroyed() && readerWindow.webContents.getURL().indexOf(arg.bookKey) > -1) {
      readerWindow.reload();
    }
  });
  ipcMain.handle("reload-main", (event, arg) => {
    if (mainWin) {
      mainWin.reload();
    }
  });

  ipcMain.handle("new-chat", (event, config) => {
    if (!chatWindow && mainWin) {
      let bounds = mainWin.getBounds();
      chatWindow = new BrowserWindow({
        ...options,
        width: 450,
        height: bounds.height,
        x: bounds.x + (bounds.width - 450),
        y: bounds.y,
        frame: true,
        hasShadow: true,
        transparent: false,
      });
      chatWindow.loadURL(config.url);
      chatWindow.on("close", (event) => {
        chatWindow && chatWindow.destroy();
        chatWindow = null;
      });
    } else if (chatWindow && !chatWindow.isDestroyed()) {
      chatWindow.show();
      chatWindow.focus();
    }
  });

  ipcMain.handle("google-picker", (event, config) => {
    if (!googlePickerView && mainWin) {
      googlePickerView = new WebContentsView({ ...options, transparent: true })
      mainWin.contentView.addChildView(googlePickerView)
      let { width, height } = mainWin.getContentBounds()
      googlePickerView.setBounds({ x: 0, y: 0, width, height })
      googlePickerView.setBackgroundColor("#00000000");
      googlePickerView.webContents.loadURL(config.url)
    }
  });
  ipcMain.on('picker-action', (event, config) => {
    //将数据传递给主窗口

    if (mainWin && !mainWin.isDestroyed() && config.action === 'picked') {
      mainWin.webContents.send('picker-finished', config);
    }
    if (googlePickerView && (config.action === 'cancel' || config.action === 'picked')) {
      mainWin.contentView.removeChildView(googlePickerView);
      googlePickerView = null;
    }
  });
  ipcMain.handle('clear-all-data', (event, config) => {
    store.clear();
  });
  ipcMain.handle("new-tab", (event, config) => {
    if (mainWin) {
      mainView = new WebContentsView(options)
      mainWin.contentView.addChildView(mainView)
      let { width, height } = mainWin.getContentBounds()
      mainView.setBounds({ x: 0, y: 0, width: width, height: height })
      mainView.webContents.loadURL(config.url)
    }
  });
  ipcMain.handle("reload-tab", (event, config) => {
    if (mainWin && mainView) {
      mainView.webContents.reload()
    }
  });
  ipcMain.handle("adjust-tab-size", (event, config) => {
    if (mainWin && mainView) {
      let { width, height } = mainWin.getContentBounds()
      mainView.setBounds({ x: 0, y: 0, width: width, height: height })
    }
  });
  ipcMain.handle("exit-tab", (event, message) => {
    if (mainWin && mainView) {
      mainWin.contentView.removeChildView(mainView)
    }
  });
  ipcMain.handle("enter-tab-fullscreen", () => {
    if (mainWin && mainView) {
      mainWin.setFullScreen(true);
      console.log("enter full");
    }
  });
  ipcMain.handle("exit-tab-fullscreen", () => {
    if (mainWin && mainView) {
      mainWin.setFullScreen(false);
      console.log("exit full");
    }
  });
  ipcMain.handle("enter-fullscreen", () => {
    if (readerWindow) {
      readerWindow.setFullScreen(true);
      console.log("enter full");
    }
  });
  ipcMain.handle("exit-fullscreen", () => {
    if (readerWindow) {
      readerWindow.setFullScreen(false);
      console.log("exit full");
    }
  });
  ipcMain.handle("open-url", (event, config) => {
    if (!urlWindow || urlWindow.isDestroyed()) {
      urlWindow = new BrowserWindow();
    }
    urlWindow.loadURL(config.url);
    urlWindow.focus();
    event.returnvalue = true;
  });
  ipcMain.handle("switch-moyu", (event, arg) => {
    let id;
    if (store.get("isPreventSleep") === "yes") {
      id = powerSaveBlocker.start("prevent-display-sleep");
      console.log(powerSaveBlocker.isStarted(id));
    }
    if (readerWindow) {
      readerWindow.close();
      if (store.get("isMergeWord") === "yes") {
        delete options.backgroundColor
      }
      const scaleRatio = store.get("windowDisplayScale") || 1
      Object.assign(options, {
        width: parseInt(store.get("windowWidth") || 1050) / scaleRatio,
        height: parseInt(store.get("windowHeight") || 660) / scaleRatio,
        x: parseInt(store.get("windowX")),
        y: parseInt(store.get("windowY")),
        frame: store.get("isMergeWord") !== "yes" ? false : true,
        hasShadow: store.get("isMergeWord") !== "yes" ? false : true,
        transparent: store.get("isMergeWord") !== "yes" ? true : false,
      });
      options.webPreferences.nodeIntegrationInSubFrames = true;

      store.set(
        "isMergeWord",
        store.get("isMergeWord") !== "yes" ? "yes" : "no"
      );
      if (readerWindow) {
        readerWindowList.push(readerWindow)
      }
      readerWindow = new BrowserWindow(options);

      readerWindow.loadURL(store.get("url"));
      readerWindow.on("close", (event) => {
        if (!readerWindow.isDestroyed()) {
          let bounds = readerWindow.getBounds();
          const currentDisplay = screen.getDisplayMatching(bounds);
          const primaryDisplay = screen.getPrimaryDisplay();
          if (bounds.width > 0 && bounds.height > 0) {
            store.set({
              windowWidth: bounds.width,
              windowHeight: bounds.height,
              windowX: readerWindow.isMaximized() && currentDisplay.id === primaryDisplay.id ? 0 : bounds.x,
              windowY: readerWindow.isMaximized() && currentDisplay.id === primaryDisplay.id ? 0 : (bounds.y < 0 ? 0 : bounds.y),
            });
          }
        }
        if (store.get("isPreventSleep") && !readerWindow.isDestroyed()) {
          id && powerSaveBlocker.stop(id);
        }
        mainWin.webContents.send('reading-finished', {});
      });
    }
    event.returnvalue = false;
  });
  ipcMain.on("storage-location", (event, config) => {
    event.returnValue = path.join(dirPath, "data");
  });
  ipcMain.on("get-dirname", (event, arg) => {
    event.returnValue = __dirname;
  });
  ipcMain.on("system-color", (event, arg) => {
    event.returnValue = nativeTheme.shouldUseDarkColors || false;
  });
  ipcMain.on("check-main-open", (event, arg) => {
    event.returnValue = mainWin ? true : false;
  });
  ipcMain.on("get-file-data", function (event) {
    if (fs.existsSync(path.join(dirPath, "log.json"))) {
      const _data = JSON.parse(
        fs.readFileSync(path.join(dirPath, "log.json"), "utf-8") || "{}"
      );
      if (_data && _data.filePath) {
        filePath = _data.filePath;
        fs.writeFileSync(path.join(dirPath, "log.json"), "", "utf-8");
      }
    }

    event.returnValue = filePath;
    filePath = null;
  });
  ipcMain.on("check-file-data", function (event) {
    if (fs.existsSync(path.join(dirPath, "log.json"))) {
      const _data = JSON.parse(
        fs.readFileSync(path.join(dirPath, "log.json"), "utf-8") || "{}"
      );
      if (_data && _data.filePath) {
        filePath = _data.filePath;
      }
    }

    event.returnValue = filePath;
    filePath = null;
  });
};


app.on("ready", () => {
  createMainWin();
});
app.on("window-all-closed", () => {
  app.quit();
});
app.on("open-file", (e, pathToFile) => {
  filePath = pathToFile;
});
// Register protocol handler
app.setAsDefaultProtocolClient('koodo-reader');
// Handle deep linking
app.on('second-instance', (event, commandLine) => {
  const url = commandLine.pop();
  if (url) {
    handleCallback(url);
  }
});

// Handle MacOS deep linking
app.on('open-url', (event, url) => {
  event.preventDefault();
  handleCallback(url);
});
const handleCallback = (url) => {
  try {
    // 检查 URL 是否有效
    if (!url.startsWith('koodo-reader://')) {
      console.error('Invalid URL format:', url);
      return;
    }

    // 解析 URL
    const parsedUrl = new URL(url);
    const code = parsedUrl.searchParams.get('code');
    const state = parsedUrl.searchParams.get('state');

    if (code && mainWin) {
      mainWin.webContents.send('oauth-callback', { code, state });
    }
  } catch (error) {
    console.error('Error handling callback URL:', error);
    console.log('Problematic URL:', url);
  }
};