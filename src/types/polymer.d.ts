declare namespace Polymer {
    class Element extends HTMLElement {
        static readonly is: string;
        static get properties(): Record<string, unknown>;
        $: Record<string, any>;
        ready(): void;
        connectedCallback(): void;
        disconnectedCallback(): void;
        attributeChangedCallback(name: string, oldVal: string | null, newVal: string | null): void;
    }

    namespace RenderStatus {
        function afterNextRender(context: any, callback: (...args: any[]) => void): void;
    }
}
