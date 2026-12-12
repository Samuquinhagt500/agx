FROM node:20-alpine

WORKDIR /app

# sql.js nao precisa de ferramentas de compilacao (sem better-sqlite3)
COPY package*.json ./
RUN npm install --production

COPY . .

# Garante que os arquivos do frontend (incluindo os novos da Fase 2)
# realmente entraram na imagem. O .dockerignore nao exclui .js.
RUN test -f offline.js && test -f app.js && test -f api.js && test -f index.html && test -f glass.css

EXPOSE 3000

# /data fica persistido via volume no docker-compose
VOLUME /data

CMD ["node", "server.js"]