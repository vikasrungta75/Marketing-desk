FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY db ./db
COPY src ./src
COPY public ./public
COPY scripts ./scripts
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
