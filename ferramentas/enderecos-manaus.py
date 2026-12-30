#!/usr/bin/env python3
"""
Gera o índice de endereços de Manaus que o formulário de GR usa para pôr o ponto na frente da casa
a partir do CEP e do número (js/gr-form.js lê os arquivos de assets/enderecos/).

Fonte: CNEFE, o Cadastro Nacional de Endereços para Fins Estatísticos do IBGE (Censo 2022). É público
e traz a coordenada de cada endereço visitado pelo recenseador. Baixe o arquivo de Manaus em:
  https://ftp.ibge.gov.br/Cadastro_Nacional_de_Enderecos_para_Fins_Estatisticos/Censo_Demografico_2022/Arquivos_CNEFE/CSV/Municipio/13_AM/1302603_MANAUS.zip

Uso:
  python3 -I ferramentas/enderecos-manaus.py /caminho/1302603_MANAUS.zip

Saída: um arquivo por começo de CEP (5 números), por exemplo assets/enderecos/69028.json, assim:
  { "000": [lat0, lng0, numero, dlat, dlng, numero, dlat, dlng, ...], ... }
A chave é o fim do CEP (3 números). lat0/lng0 são o primeiro ponto, em milionésimos de grau; cada número da rua
vem com a diferença para esse primeiro ponto. Só entram coordenadas medidas no próprio endereço (níveis 1 e 2 do
IBGE) e endereços com número. Quando o mesmo número aparece mais de uma vez (apartamentos, casa dos fundos),
fica o ponto do meio.
"""
import csv
import io
import json
import math
import os
import statistics
import sys
import zipfile
from collections import defaultdict

AQUI = os.path.dirname(os.path.abspath(__file__))
SAIDA = os.path.join(AQUI, '..', 'assets', 'enderecos')
LONGE_KM = 5   # ponto a mais disso do meio do CEP: CEP anotado errado, fica de fora


def km(a, b):
    x = math.radians(b[1] - a[1]) * math.cos(math.radians((a[0] + b[0]) / 2))
    y = math.radians(b[0] - a[0])
    return 6371 * math.hypot(x, y)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    z = zipfile.ZipFile(sys.argv[1])
    f = io.TextIOWrapper(z.open(z.namelist()[0]), encoding='utf-8', errors='replace', newline='')
    linhas = csv.reader(f, delimiter=';')
    col = {nome: i for i, nome in enumerate(next(linhas))}
    pontos = defaultdict(lambda: defaultdict(list))   # cep -> número -> [(lat, lng), ...]
    lidas = 0
    for l in linhas:
        lidas += 1
        cep, num = l[col['CEP']], l[col['NUM_ENDERECO']]
        if len(cep) != 8 or not cep.isdigit() or not num.isdigit() or int(num) == 0:
            continue
        if l[col['NV_GEO_COORD']] not in ('1', '2'):
            continue
        try:
            lat, lng = float(l[col['LATITUDE']]), float(l[col['LONGITUDE']])
        except ValueError:
            continue
        pontos[cep][int(num)].append((lat, lng))

    arquivos = defaultdict(dict)
    total = fora = 0
    for cep, numeros in pontos.items():
        meio = {n: (statistics.median(p[0] for p in ps), statistics.median(p[1] for p in ps)) for n, ps in numeros.items()}
        centro = (statistics.median(p[0] for p in meio.values()), statistics.median(p[1] for p in meio.values()))
        bons = {n: p for n, p in meio.items() if km(centro, p) <= LONGE_KM}
        fora += len(meio) - len(bons)
        if not bons:
            continue
        ordem = sorted(bons)
        lat0, lng0 = round(bons[ordem[0]][0] * 1e6), round(bons[ordem[0]][1] * 1e6)
        v = [lat0, lng0]
        for n in ordem:
            v += [n, round(bons[n][0] * 1e6) - lat0, round(bons[n][1] * 1e6) - lng0]
        arquivos[cep[:5]][cep[5:]] = v
        total += len(ordem)

    os.makedirs(SAIDA, exist_ok=True)
    tamanho = 0
    for prefixo, dados in arquivos.items():
        caminho = os.path.join(SAIDA, f'{prefixo}.json')
        with open(caminho, 'w', encoding='utf-8') as out:
            json.dump(dict(sorted(dados.items())), out, separators=(',', ':'))
        tamanho += os.path.getsize(caminho)
    print(f'{lidas} linhas lidas; {len(pontos)} CEPs; {total} endereços com número; {fora} de fora (longe do CEP); '
          f'{len(arquivos)} arquivos em assets/enderecos, {tamanho / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
