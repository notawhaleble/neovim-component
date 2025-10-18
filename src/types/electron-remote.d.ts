declare namespace Electron {
    namespace CrossProcessExports {
        interface RemoteMainInterface {
            requireModule?(module: string): unknown;
        }
    }
}
