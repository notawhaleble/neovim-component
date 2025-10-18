var path = require('path');
var electron = require('electron');
var remoteMain = require('@electron/remote/main');

remoteMain.initialize();

var app = electron.app;
var BrowserWindow = electron.BrowserWindow;
var index_html = 'file://' + path.join(__dirname, 'index.html');
var win = null;

function createWindow() {
    win = new BrowserWindow({
        width: 1000,
        height: 600,
        useContentSize: true,
        webPreferences: {
            contextIsolation: false,
            nodeIntegration: true,
        },
    });
    remoteMain.enable(win.webContents);
    win.on('closed', function() {
        win = null;
    });
    win.loadURL(index_html);
    if (process.env['NODE_ENV'] !== 'production') {
        win.webContents.openDevTools({ mode: 'detach' });
    }
}

app.whenReady().then(createWindow);

app.on('activate', function() {
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});

app.on('window-all-closed', function() {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
