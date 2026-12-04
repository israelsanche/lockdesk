#!/usr/bin/env python3
"""Builds the single-file Scriptable widget: shared engine (docs/engine.js) + widget/main.js.

Usage: python3 widget/build_widget.py <data.json URL> <output file>
"""
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
url = sys.argv[1] if len(sys.argv) > 1 else "https://YOUR-NAME.github.io/lockdesk/data.json"
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(root, "widget", "LockDesk.js")
engine = open(os.path.join(root, "docs", "engine.js")).read()
main = open(os.path.join(root, "widget", "main.js")).read().replace("__DATA_URL__", url)
header = "// LockDesk widget for Scriptable. Generated file: edit widget/main.js and docs/engine.js, then rebuild.\n"
wrapped = ("const Engine = (function () { var module = { exports: {} };\n" + engine + "\nreturn module.exports; })();\n\n")
with open(out, "w") as f:
    f.write(header + wrapped + main)
print("wrote", out, os.path.getsize(out), "bytes")
