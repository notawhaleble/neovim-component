/// <reference path="./types/polymer.d.ts"/>
/// <reference path="./types/electron-remote.d.ts"/>
declare namespace NodeJS {
    interface Global {
        require(mod: string): any;
    }
}
