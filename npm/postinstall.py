#!/usr/bin/env python3
###############################################################################
"""
deno-compat: @ledgerhq/* ESM fix

@ledgerhq packages export "import" -> lib-es/*.js which use extensionless
relative imports (e.g. from "./errors"). Deno strictly requires .js
extensions in ESM, causing ERR_MODULE_NOT_FOUND. Removing the "import"
condition forces Deno (and Node) to use the CJS entry via "default".
"""
import glob, json, sys
from pathlib import Path

###############################################################################


def resolve_paths(arguments):
    """Accept file paths, package directories, or literal glob patterns."""
    paths = []
    for arg in arguments or ["node_modules/@ledgerhq"]:
        path = Path(arg)
        if path.is_dir():
            package_file = path / "package.json"
            if package_file.is_file():
                paths.append(package_file)
            else:
                paths.extend(sorted(path.glob("*/package.json")))
        elif any(ch in arg for ch in "*?["):
            paths.extend(sorted(Path(match) for match in glob.glob(arg)))
        else:
            paths.append(path)
    return paths


paths = resolve_paths(sys.argv[1:])
if not paths:
    sys.exit("postinstall.py: no @ledgerhq package.json files found")

###############################################################################

for path in paths:
    if not path.is_file():
        sys.exit(f"postinstall.py: package.json not found: {path}")
    with path.open() as f:
        d = json.load(f)
    changed = False
    for key in d.get("exports", {}):
        v = d["exports"][key]
        if isinstance(v, dict) and "import" in v:
            del v["import"]
            changed = True
    if changed:
        with path.open("w") as f:
            json.dump(d, f, indent=2, ensure_ascii=False)
            f.write("\n")

###############################################################################
###############################################################################
