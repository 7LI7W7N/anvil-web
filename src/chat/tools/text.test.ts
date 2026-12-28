import { describe, expect, test } from "bun:test";
import { cleanOutput, folderOf, parseBash, parseRead, selector, shellOf } from "./text";

describe("cleanOutput", () => {
  test("strips ANSI and collapses carriage-return progress", () => {
    expect(cleanOutput("\x1b[32mok\x1b[0m\n10%\r50%\r100%\ndone")).toBe("ok\n100%\ndone");
    expect(cleanOutput("a\r\nb\r\n")).toBe("a\nb\n");
  });
});

describe("parseBash", () => {
  test("reads exit code and wall time", () => {
    expect(parseBash("boom\n\n\nWall time: 16.19 seconds\n\nCommand exited with code 1")).toEqual({ output: "boom", exit: 1, seconds: 16.19 });
    expect(parseBash("(no output, exit code 0)\n\nWall time: 8.05 seconds")).toEqual({ output: "", exit: 0, seconds: 8.05 });
    expect(parseBash("plain")).toEqual({ output: "plain", exit: undefined, seconds: undefined });
  });
});

describe("parseRead", () => {
  test("strips header and row prefixes", () => {
    expect(parseRead("[a.ts#98DF]\n5:x\n6:\n7:y")).toEqual({ code: "x\n\ny", start: 5, note: undefined });
    expect(parseRead("1:a\n2:b\n[Showing lines 1-2 of 9]")).toEqual({ code: "a\nb", start: 1, note: "[Showing lines 1-2 of 9]" });
  });
  test("leaves unprefixed text alone", () => {
    expect(parseRead("hello\nworld")).toEqual({ code: "hello\nworld" });
  });
});

describe("selector", () => {
  test("splits line ranges", () => {
    expect(selector("src/a.ts:50-80")).toEqual({ file: "src/a.ts", start: 50, end: 80 });
    expect(selector("src/a.ts:50+30")).toEqual({ file: "src/a.ts", start: 50, end: 79 });
    expect(selector("src/a.ts:50")).toEqual({ file: "src/a.ts", start: 50 });
    expect(selector("C:/a.ts")).toEqual({ file: "C:/a.ts" });
  });
});

describe("shellOf and folderOf", () => {
  test("names the shell from the command prefix", () => {
    expect(shellOf('powershell -NoProfile -Command "Stop-Process -Id 1"')).toBe("PowerShell");
    expect(shellOf("pwsh -c ls")).toBe("PowerShell");
    expect(shellOf('"C:\\Windows\\System32\\cmd.exe" /c dir')).toBe("cmd");
    expect(shellOf("ls -la")).toBe("bash");
  });
  test("takes the last folder segment", () => {
    expect(folderOf("C:\\Users\\me\\Temp\\")).toBe("Temp");
    expect(folderOf("/a/b/anvil-web-lab")).toBe("anvil-web-lab");
    expect(folderOf(undefined)).toBeUndefined();
  });
});
