export type DispatchCallback<T> = (payload: T) => void;

export default class Dispatcher<T> {
    private callbacks: Map<string, DispatchCallback<T>> = new Map();
    private lastId = 1;

    register(callback: DispatchCallback<T>): string {
        if (typeof callback !== 'function') {
            throw new TypeError('Dispatcher callback must be a function');
        }
        const id = `ID_${this.lastId++}`;
        this.callbacks.set(id, callback);
        return id;
    }

    unregister(id: string): void {
        if (!this.callbacks.delete(id)) {
            throw new Error(`Dispatcher.unregister(...): '${id}' is not a registered callback.`);
        }
    }

    dispatch(payload: T): void {
        for (const callback of this.callbacks.values()) {
            callback(payload);
        }
    }
}
