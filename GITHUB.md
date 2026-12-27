# Usar o projeto com GitHub

A Arena não oferece um conector GitHub nesta sessão. O acesso pode ser feito pelo Git no terminal, usando uma chave SSH de deploy com permissão de escrita. Nunca envie senha, token privado ou a chave privada no chat.

## 1. Crie o repositório

No GitHub, crie um repositório (pode ser privado), por exemplo `corta-rapido`. Não marque a opção de criar README, licença ou `.gitignore`: o projeto já tem esses arquivos.

## 2. Adicione a chave pública

Abra **Settings → Deploy keys → Add deploy key** no repositório. No ambiente da Arena, abra `github-deploy-key.pub` e cole o conteúdo; marque **Allow write access**. A chave pública pode ser compartilhada; a chave privada fica somente neste ambiente da Arena. O arquivo não é versionado.

Depois, envie aqui a URL SSH do repositório, no formato:

```text
git@github.com:SEU-USUARIO/corta-rapido.git
```

Com isso, posso clonar, editar, criar commits e fazer push. Se este ambiente da Arena for reiniciado e a chave privada desaparecer, gere uma nova chave comigo e substitua a chave pública no GitHub.

## 3. O que vai para o Git

O `.gitignore` já exclui `node_modules`, `dist`, caches e o `.exe`. O executável atual tem cerca de 107 MiB e passa do limite de 100 MiB para arquivos comuns no GitHub. Não use `git add .` sem revisar: o `.exe` deve ficar fora do repositório.

O workflow `.github/workflows/windows-release.yml` compila o executável no Windows e publica em **GitHub Releases** quando você criar uma tag `v1.0.0`, `v1.0.1`, etc. Também pode ser executado manualmente em **Actions → Build Windows portátil → Run workflow**; nesse caso, o arquivo fica como artefato da execução.

## 4. Primeiro envio (se você quiser fazer no seu computador)

No diretório do projeto:

```bash
git init -b main
git add .
git commit -m "Inicializa Corta Rápido"
git remote add origin git@github.com:SEU-USUARIO/corta-rapido.git
git push -u origin main
```

Se você me enviar a URL SSH depois de adicionar a chave pública, posso fazer o primeiro envio e os próximos commits por você. Não é necessário enviar o `.exe` para o Git: o workflow gera uma nova cópia no GitHub.
