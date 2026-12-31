# Serviço de pagamento dos ingressos (roda no Easypanel, separado do site).
# É o único lugar onde ficam as credenciais do Mercado Pago: nas variáveis do serviço, nunca no código.
# No Easypanel: serviço do tipo App, com esta pasta (pagamento) como pasta de build e a porta 8080.
FROM node:22-alpine

WORKDIR /app
COPY servidor.mjs ./

USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "servidor.mjs"]
