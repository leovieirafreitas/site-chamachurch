# Serviço do Google Drive do Criativo (roda no Easypanel, separado do site).
# Dentro dele: o rclone (quem fala com o Google) e o servidor.mjs (quem confere a sessão do Criativo).
# No Easypanel: serviço do tipo App, com esta pasta (drive) como pasta de build e a porta 8080.
FROM node:22-alpine

RUN apk add --no-cache rclone ca-certificates

WORKDIR /app
COPY servidor.mjs ./

USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "servidor.mjs"]
