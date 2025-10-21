import log = require('loglevel');

function resolveNodeEnv() {
    if (typeof process !== 'undefined' && process?.env?.NODE_ENV) {
        return process.env.NODE_ENV;
    }
    try {
        const electron = global.require('electron');
        if (electron?.process?.env?.NODE_ENV) {
            return electron.process.env.NODE_ENV;
        }
        const sendSync = electron?.ipcRenderer?.sendSync?.bind(electron.ipcRenderer);
        if (sendSync) {
            const env = sendSync('neovim:get-node-env');
            if (typeof env === 'string' && env.length > 0) {
                return env;
            }
        }
    } catch (e) {
        /* noop */
    }
    return 'production';
}

export const NODE_ENV = resolveNodeEnv();

if (NODE_ENV === 'production') {
    log.setLevel('ERROR');
} else if (NODE_ENV === 'debug' || NODE_ENV === 'dev' || NODE_ENV === 'development') {
    log.setLevel('DEBUG');
} else {
    log.setLevel('INFO');
}

export default log;
