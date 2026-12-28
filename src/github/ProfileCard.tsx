import { lazy, Suspense, useEffect, useState, type ComponentType } from "react";
import * as React from "react";
import * as Jsx from "react/jsx-runtime";
import type { LanyardProps } from "../components/reactbits/Lanyard/Lanyard";
import { usePalette, type Palette } from "../shell/colors";
import { useMedia } from "../shell/prefs";
import type { Contributions, Lang, Profile } from "./data";
import { iconPath, langColor } from "./LangIcon";

// Bun.serve inlines dynamic imports, so three.js is served as its own module (server/github.ts) and only fetched here.
const Lanyard = lazy(() => {
  Object.assign(globalThis, { __anvilReact: React, __anvilJsx: Jsx });
  const url = "/api/github/lanyard.js"; // variable specifier: the bundler must not resolve it
  return import(/* @vite-ignore */ url) as Promise<{ default: ComponentType<LanyardProps> }>;
});

const W = 1024;
const H = 1440;
const SANS = '"Geist", system-ui, sans-serif';
const MONO = '"Geist Mono", ui-monospace, monospace';

function webgl(): boolean {
  if (new URLSearchParams(location.search).has("nowebgl")) return false; // test hook: force the fallback
  const c = document.createElement("canvas");
  return !!(c.getContext("webgl2") ?? c.getContext("webgl"));
}

async function avatar(url: string): Promise<HTMLImageElement | null> {
  return new Promise((res) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = url;
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, lh: number, lines: number) {
  const words = text.split(/\s+/);
  let line = "";
  let n = 0;
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > max && line) {
      if (++n >= lines) return void ctx.fillText(`${line}…`, x, y + (n - 1) * lh);
      ctx.fillText(line, x, y + (n - 1) * lh);
      line = w;
    } else line = t;
  }
  ctx.fillText(line, x, y + n * lh);
}

async function faces(p: Profile, langs: Lang[], cal: Contributions | null, pal: Palette): Promise<[string, string]> {
  await Promise.all([document.fonts.load(`600 64px ${SANS}`), document.fonts.load(`400 40px ${SANS}`), document.fonts.load(`400 40px ${MONO}`)]).catch(() => undefined);
  const img = await avatar(p.avatarUrl);
  const mk = () => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("2d canvas unavailable");
    ctx.textBaseline = "alphabetic";
    return [c, ctx] as const;
  };

  const [front, f] = mk();
  f.fillStyle = pal.surface;
  f.fillRect(0, 0, W, H);
  f.fillStyle = pal.accent;
  f.fillRect(0, 0, W, 24);
  f.fillStyle = pal.soft;
  f.font = `600 34px ${MONO}`;
  f.fillText("GITHUB  /  ID", 80, 130);
  const ax = 80, ay = 190, as = 420;
  f.fillStyle = pal.heat[0];
  f.fillRect(ax, ay, as, as);
  f.filter = pal.gray ? "grayscale(1)" : "none";
  if (img) f.drawImage(img, ax, ay, as, as);
  f.filter = "none";
  f.strokeStyle = pal.accent;
  f.lineWidth = 8;
  f.strokeRect(ax - 4, ay - 4, as + 8, as + 8);
  f.fillStyle = "#ffffff";
  f.font = `600 84px ${SANS}`;
  f.fillText(p.name || p.login, 80, 720, W - 160);
  f.fillStyle = pal.soft;
  f.font = `400 48px ${MONO}`;
  f.fillText(`@${p.login}`, 80, 790);
  f.fillStyle = pal.dim;
  f.font = `400 38px ${SANS}`;
  if (p.bio) wrap(f, p.bio, 80, 860, W - 160, 52, 3);
  const stats: [string, number][] = [["followers", p.followers], ["following", p.following], ["repos", p.publicRepos + p.privateRepos]];
  stats.forEach(([label, n], i) => {
    const x = 80 + i * 300;
    f.fillStyle = "#ffffff";
    f.font = `600 72px ${SANS}`;
    f.fillText(String(n), x, 1090);
    f.fillStyle = pal.dim;
    f.font = `400 32px ${SANS}`;
    f.fillText(label, x, 1138);
  });
  f.fillStyle = pal.line;
  f.fillRect(80, 1190, W - 160, 3);
  langs.filter((l) => l.name !== "Other").slice(0, 3).forEach((l, i) => {
    const x = 80 + i * 300;
    const path = iconPath(l.name);
    f.fillStyle = langColor(l.name, l.color, pal);
    if (path) {
      f.save();
      f.translate(x, 1236);
      f.scale(3, 3);
      f.fill(new Path2D(path));
      f.restore();
    } else f.fillRect(x, 1250, 44, 44);
    f.fillStyle = "#ffffff";
    f.font = `400 34px ${SANS}`;
    f.fillText(l.name, x + 90, 1288, 190);
  });

  const [back, b] = mk();
  b.fillStyle = pal.bg;
  b.fillRect(0, 0, W, H);
  b.fillStyle = pal.accent;
  b.fillRect(0, H - 24, W, 24);
  b.fillStyle = pal.soft;
  b.font = `600 34px ${MONO}`;
  b.fillText("CONTRIBUTIONS", 80, 130);
  b.fillStyle = "#ffffff";
  b.font = `600 220px ${SANS}`;
  b.fillText(String(cal?.total ?? "-"), 80, 400);
  b.fillStyle = pal.dim;
  b.font = `400 40px ${SANS}`;
  b.fillText("in the last year", 80, 470);
  if (cal) {
    const cell = 13, gap = 4, step = cell + gap;
    const weeks = cal.weeks.slice(-52);
    const ox = (W - weeks.length * step + gap) / 2;
    weeks.forEach((w, wi) =>
      w.forEach((d) => {
        b.fillStyle = pal.heat[d.level] ?? pal.heat[0];
        b.fillRect(ox + wi * step, 560 + new Date(`${d.date}T00:00:00`).getDay() * step, cell, cell);
      }),
    );
  }
  b.fillStyle = "#ffffff";
  b.font = `600 96px ${SANS}`;
  b.fillText("Anvil", 80, 1250);
  b.fillStyle = pal.dim;
  b.font = `400 38px ${MONO}`;
  b.fillText(`github.com/${p.login}`, 80, 1320);
  return [front.toDataURL("image/png"), back.toDataURL("image/png")];
}

function Plain({ p, langs }: { p: Profile; langs: Lang[] }) {
  const { gray } = usePalette();
  return (
    <div className="flex h-full flex-col gap-3 border border-line bg-bg p-4">
      <img src={p.avatarUrl} alt="" className={`aspect-square w-32 border-2 border-accent object-cover${gray ? " grayscale" : ""}`} />
      <div>
        <p className="t-section">{p.name || p.login}</p>
        <p className="font-mono text-sm text-accent-soft">@{p.login}</p>
      </div>
      {p.bio ? <p className="text-sm text-muted">{p.bio}</p> : null}
      <p className="text-sm text-muted">
        <b className="text-fg">{p.followers}</b> followers · <b className="text-fg">{p.following}</b> following ·{" "}
        <b className="text-fg">{p.publicRepos + p.privateRepos}</b> repos
      </p>
      <p className="t-meta">{langs.slice(0, 3).map((l) => l.name).join(" · ")}</p>
    </div>
  );
}

export function ProfileCard({ profile, langs, cal }: { profile: Profile; langs: Lang[]; cal: Contributions | null }) {
  const pal = usePalette();
  const reduce = useMedia("(prefers-reduced-motion: reduce)");
  const [ok] = useState(webgl);
  const [img, setImg] = useState<[string, string] | null>(null);
  const ready = langs.length > 0 && cal !== null;
  useEffect(() => {
    if (!ok || !ready) return;
    let live = true;
    faces(profile, langs, cal, pal).then((f) => live && setImg(f)).catch(() => live && setImg(null));
    return () => {
      live = false;
    };
  }, [ok, ready, profile, langs, cal, pal]);

  if (!ok || (ready && !img)) return <Plain p={profile} langs={langs} />;
  return (
    <div className="relative h-full min-h-[460px]">
      {img ? (
        <Suspense fallback={null}>
          <Lanyard
            frontImage={img[0]}
            backImage={img[1]}
            cardColor={pal.surface}
            cornerRadius={0}
            size={0.9}
            strapColor={pal.accent}
            metal="silver"
            finish="matte"
            interactive={!reduce}
            intro={!reduce}
            breeze={reduce ? 0 : 0.5}
            className="absolute inset-0"
          />
        </Suspense>
      ) : null}
      <span className="sr-only">
        {profile.name || profile.login}, @{profile.login}: {profile.followers} followers, {profile.publicRepos + profile.privateRepos} repositories
      </span>
    </div>
  );
}
