FROM node:20-alpine

WORKDIR /app

# sql.js não precisa de ferramentas de compilação (sem better-sqlite3)
COPY package*.json ./
RUN npm install --production

COPY . .

EXPOSE 3000

# /data fica persistido via volume no docker-compose
VOLUME /data

CMD ["node", "server.js"]
