FROM node:20-alpine

WORKDIR /app

# Copiamos primero los package para aprovechar la caché de Docker
COPY package*.json ./
RUN npm install --production

# Copiamos el código fuente
COPY src ./src

EXPOSE 7000

CMD ["npm", "start"]