var path = require('path');
var electron = require('electron');

var app = electron.app;
var BrowserWindow = electron.BrowserWindow;
var ipcMain = electron.ipcMain;
var index_html = 'file://' + path.join(__dirname, 'index.html');
var win = null;
var ipcHandlersRegistered = false;

function registerIpcHandlers() {
    if (ipcHandlersRegistered) {
        return;
    }
    ipcHandlersRegistered = true;
    ipcMain.handle('neovim:quit-app', function() {
        app.quit();
    });
    ipcMain.handle('neovim:get-argv', function() {
        return process.argv.slice();
    });
    ipcMain.handle('neovim:set-represented-filename', function(event, filePath) {
        if (process.platform !== 'darwin' || !filePath) {
            return false;
        }
        var senderWindow = BrowserWindow.fromWebContents(event.sender);
        if (senderWindow && typeof senderWindow.setRepresentedFilename === 'function') {
            senderWindow.setRepresentedFilename(filePath);
            return true;
        }
        return false;
    });
    ipcMain.on('neovim:get-node-env', function(event) {
        event.returnValue = process.env.NODE_ENV || 'production';
    });
}

function createWindow() {
    registerIpcHandlers();
    win = new BrowserWindow({
        width: 1000,
        height: 600,
        useContentSize: true,
        webPreferences: {
            contextIsolation: false,
            nodeIntegration: true,
        },
    });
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
