import log = require('loglevel');

function resolveNodeEnv() {
    try {
        const remote = global.require('@electron/remote');
        if (remote && remote.process && remote.process.env && remote.process.env.NODE_ENV) {
            return remote.process.env.NODE_ENV;
        }
    } catch (e) {
        /* noop */
    }
    try {
        const electron = global.require('electron');
        if (electron?.remote?.process?.env?.NODE_ENV) {
            return electron.remote.process.env.NODE_ENV;
        }
        if (electron?.process?.env?.NODE_ENV) {
            return electron.process.env.NODE_ENV;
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
