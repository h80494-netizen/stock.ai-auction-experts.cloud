#!/usr/bin/env python3
"""
Backend Pre-Commit / Pre-Deploy Static Verification Script.
Checks every Python file under backend/ for syntax errors (AST + py_compile)
so broken code can never be committed or deployed to the trading server.
"""
import ast
import os
import py_compile
import sys

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND_DIR = os.path.join(ROOT_DIR, "backend")

EXCLUDE_DIRS = {
    "venv",
    ".venv",
    "__pycache__",
    ".git",
    "node_modules",
    "scratch",
    "backups",
}


def verify_all_python_files(target_dir: str) -> int:
    errors = []
    checked = 0

    for dirpath, dirnames, filenames in os.walk(target_dir):
        dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
        for fname in filenames:
            if not fname.endswith(".py"):
                continue
            # Ignore ad-hoc scratch scripts
            if fname.startswith("scratch_"):
                continue
            fpath = os.path.join(dirpath, fname)
            checked += 1
            try:
                with open(fpath, "r", encoding="utf-8-sig") as f:
                    src = f.read()
                ast.parse(src, filename=fpath)
                py_compile.compile(fpath, doraise=True)
            except SyntaxError as e:
                rel = os.path.relpath(fpath, ROOT_DIR)
                errors.append(f"[SYNTAX ERROR] {rel}:{e.lineno}:{e.offset} - {e.msg}")
            except Exception as e:
                rel = os.path.relpath(fpath, ROOT_DIR)
                errors.append(f"[COMPILE ERROR] {rel} - {e}")

    if errors:
        print("==========================================")
        print("  [BLOCKED] Backend Syntax Check Failed!")
        print("==========================================")
        for err in errors:
            print("  " + err)
        print(f"Total checked: {checked}, Failed: {len(errors)}")
        return 1

    print(f"[OK] Backend verification passed ({checked} Python files clean).")
    return 0


if __name__ == "__main__":
    sys.exit(verify_all_python_files(BACKEND_DIR))
