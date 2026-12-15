FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
COPY app.properties ./app.properties
COPY app.*.properties ./

RUN npm install --omit=dev

COPY src ./src
COPY jobs ./jobs

EXPOSE 7000

CMD ["npm", "start"]
