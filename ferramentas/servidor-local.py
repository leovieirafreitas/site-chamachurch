#!/usr/bin/env python3
"""
Servidor para ver o site no próprio computador: http://localhost:8080

Igual ao "python3 -m http.server", mas avisa o navegador para nunca usar
cópia antiga dos arquivos. Assim, depois de qualquer mudança, basta recarregar
a página (sem precisar limpar o cache).

Uso:  python3 ferramentas/servidor-local.py [porta]
"""
import os
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class SemCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, max-age=0')
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    porta = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    print(f'Site em http://localhost:{porta}  (Ctrl+C para parar)', flush=True)
    ThreadingHTTPServer(('127.0.0.1', porta), partial(SemCache, directory=RAIZ)).serve_forever()
