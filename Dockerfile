# Site da Chama Church: páginas estáticas servidas pelo nginx (usado pelo Easypanel).
FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY . /usr/share/nginx/html

# o que é só de trabalho (anotações, scripts, SQL do banco) não vai para o ar
RUN cd /usr/share/nginx/html \
 && rm -rf Dockerfile nginx.conf vercel.json ferramentas supabase drive pagamento *.md

EXPOSE 80
