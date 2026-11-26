FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
COPY package.json ./
COPY server/ ./server/
COPY site/ ./site/
# البيانات الحالية: تُستورد تلقائياً أول تشغيل فقط (لا تُعرض على الموقع)
COPY data/ ./data/
RUN mkdir -p /data && chown -R node:node /data /app
USER node
EXPOSE 8080
CMD ["node", "server/server.js"]
