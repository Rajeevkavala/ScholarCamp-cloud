import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

// Windows does not implement POSIX group/other mode bits. Compare the full DACL
// by SID on every open. Only newly created directories may be restricted here.
function windowsAccess() {
  const ffi: typeof import("koffi") = createRequire(import.meta.url)("koffi");
  const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const security = ffi.load(join(system, "advapi32.dll"));
  const kernel = ffi.load(join(system, "kernel32.dll"));
  const read = security.func("int __stdcall GetFileSecurityW(str16, uint32, void *, uint32, _Out_ uint32 *)");
  const convert = security.func("int __stdcall ConvertSecurityDescriptorToStringSecurityDescriptorW(void *, uint32, uint32, _Out_ void **, void *)");
  const free = kernel.func("void * __stdcall LocalFree(void *)");
  const sid = execFileSync(join(system, "whoami.exe"), ["/user", "/fo", "csv", "/nh"],
    { windowsHide: true }).toString().match(/S-1-[0-9-]+/)?.[0];
  if (!sid) throw new Error("Missing Windows user SID");

  const data = Buffer.alloc(4096);
  return (path: string, created: boolean) => {
    const name = resolve(path);
    const info = lstatSync(name);
    if (!info.isDirectory() && (!info.isFile() || info.nlink !== 1)) throw new Error("Unsafe database path");
    if (created && info.isDirectory()) {
      execFileSync(join(system, "icacls.exe"), [name, "/inheritance:r", "/grant:r", "*" + sid + ":(OI)(CI)F"],
        { windowsHide: true, stdio: "ignore" });
    }
    // OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION
    const result = [null];
    if (!read(name, 5, data, data.length, [0]) || !convert(data, 1, 5, result, null)) {
      throw new Error("Cannot inspect database permissions");
    }
    try {
      const descriptor = ffi.decode.string16(result[0]);
      const ace = "(A;" + (info.isDirectory() ? "OICI" : "");
      const expected = "O:" + sid + "D:";
      if (!descriptor.startsWith(expected) ||
          !/^(P)?(AI)?$/.test(descriptor.slice(expected.length).split("(")[0]) ||
          ![ace + ";FA;;;" + sid + ")", ace + "ID;FA;;;" + sid + ")"].includes(descriptor.slice(descriptor.indexOf("(")))) {
        throw new Error("Private Windows access required");
      }
    } finally {
      free(result[0]);
    }
  };
}

let check: ReturnType<typeof windowsAccess> | undefined;
export function requirePrivate(path: string, created: boolean) {
  check ??= windowsAccess();
  check(path, created);
}
