# Corta Rápido

Editor portátil para Windows 10/11 de 64 bits, focado somente em cortes de vídeo. Não precisa instalar, não precisa de conta e não envia vídeos para a nuvem.

## Executável

**`CortaRapido-Windows-Portable.exe`** — clique duas vezes para abrir. Na primeira execução, o aplicativo extrai seus arquivos temporariamente; isso pode levar alguns segundos. O FFmpeg e o modelo de voz estão incluídos. Não é necessário instalar Python, FFmpeg ou qualquer outro programa.

> O executável não é assinado digitalmente. Se o Windows SmartScreen mostrar um aviso, use **Mais informações → Executar assim mesmo** somente se você confiar na origem do arquivo. O SHA-256 está em `SHA256SUMS.txt`.

## Como usar

1. Abra o aplicativo e clique em **Arraste seu vídeo aqui** ou arraste um arquivo para a janela.
2. **Remover silêncio** detecta pausas por volume e, por padrão, também usa o modelo Silero VAD para identificar ausência de fala. A detecção de voz pode ser desativada em **Ajustes**.
3. Ative **Queda de volume** para remover trechos em que o áudio diminui após um nível mais alto. Ative **Queda de grave** para cortar quedas de energia abaixo de 200 Hz após grave anterior.
4. Arraste na linha do tempo para selecionar um trecho. Use **Aplicar ao trecho** para detectar pausas menores e acelerar somente essa seleção (1,25×, 1,5× ou 2×). O restante continua em velocidade normal.
5. Revise os cortes na lista e nas faixas laranjas da linha do tempo. Desmarque um corte para manter aquele trecho. **Remover** elimina uma seleção manual; **Restaurar todos** restaura os trechos removidos.
6. Clique em **Exportar vídeo** e escolha o destino. O resultado é MP4 H.264/AAC, na resolução original. O arquivo de origem nunca é sobrescrito.

## Atalhos

- Espaço: reproduzir/pausar
- I / O: marcar início/fim da seleção
- Delete: remover seleção
- Ctrl+Z / Ctrl+Shift+Z: desfazer/refazer
- + / −: zoom da linha do tempo
- Esc: limpar seleção ou fechar janela

## Limites e observações

- A detecção de voz é local e probabilística; revise os cortes antes de exportar. Não transcreve fala.
- A opção de grave é uma análise de energia de baixas frequências, não separação de instrumentos.
- Vídeos sem áudio podem ser editados manualmente. MOV/MKV/HEVC recebem uma prévia MP4 temporária quando necessário; a exportação usa o arquivo original.
- A primeira execução pode levar mais tempo por causa da extração do executável portátil. Os vídeos e exportações ficam onde você escolher; dados temporários ficam na pasta temporária do Windows.

## Desenvolvimento

```bash
npm ci
npm run dev        # prévia web em http://localhost:3000
npm test           # testes de análise e cortes
npm run package:win # gera dist/CortaRapido-Windows-Portable.exe
```

O empacotamento usa Electron 37, FFmpeg 6.1.1 e ONNX Runtime 1.14. O script baixa o FFmpeg para Windows se ele não estiver em cache. Para gerar o vídeo de demonstração, execute `python scripts/create-demo.py` com Pillow, NumPy e `espeakng-loader`, depois o comando FFmpeg documentado no script de criação (o MP4 já está incluído).

## Créditos e licenças

- FFmpeg: GPL/LGPL conforme os componentes estáticos; consulte `assets/licenses/FFmpeg-GPL3.txt` e `assets/licenses/FFmpeg-SOURCE.txt`.
- Silero VAD: MIT, consulte `assets/SILERO-LICENSE.txt`.
- ONNX Runtime: MIT, consulte `assets/licenses/ONNX-LICENSE.txt`.
- Inter: SIL Open Font License, consulte `assets/fonts/OFL.txt`.
- Foto de demonstração: Pexels, https://www.pexels.com/photo/woman-during-recording-14540964/ (uso livre sob a licença Pexels; somente no projeto de exemplo).
