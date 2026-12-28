// Bun inlines CSS url() assets as base64 (~190 KB in the stylesheet) but emits JS-imported ones as separate files.
import geist from "./fonts/Geist-Variable.woff2" with { type: "file" };
import geistMono from "./fonts/GeistMono-Variable.woff2" with { type: "file" };

const face = (family: string, url: string) =>
  `@font-face{font-family:"${family}";src:url("${url}") format("woff2");font-weight:100 900;font-style:normal;font-display:swap}`;

const style = document.createElement("style");
style.textContent = face("Geist", geist) + face("Geist Mono", geistMono);
document.head.append(style);
