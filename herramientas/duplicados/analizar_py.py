"""Funciones de los .py del servidor (sin pruebas) en el mismo formato que analizar.cjs: tokens normalizados del cuerpo."""
import ast
import io
import json
import sys
import tokenize
from pathlib import Path

raiz = Path(sys.argv[1])
salida = []
for f in sorted(raiz.glob("*.py")):
    if f.name.startswith("pruebas_"):
        continue
    fuente = f.read_text(encoding="utf-8")
    for n in ast.walk(ast.parse(fuente)):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
            cuerpo = n.body[1:] if n.body and isinstance(n.body[0], ast.Expr) and isinstance(getattr(n.body[0], "value", None), ast.Constant) else n.body
            texto = "\n".join(ast.unparse(x) for x in cuerpo)
            tokens = []
            try:
                for t in tokenize.generate_tokens(io.StringIO(texto).readline):
                    if t.type in (tokenize.NEWLINE, tokenize.NL, tokenize.INDENT, tokenize.DEDENT, tokenize.COMMENT, tokenize.ENDMARKER):
                        continue
                    tokens.append("STR" if t.type == tokenize.STRING else "NUM" if t.type == tokenize.NUMBER else t.string)
            except (tokenize.TokenError, IndentationError):
                pass
            salida.append({"nombre": n.name, "archivo": f"servidor-local/{f.name}", "linea": n.lineno,
                           "parametros": ", ".join(a.arg for a in n.args.args), "tokens": tokens, "largo": len(tokens), "texto": texto[:300]})
json.dump(salida, sys.stdout, ensure_ascii=True)
