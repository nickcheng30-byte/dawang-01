FROM node:20-alpine
WORKDIR /app
COPY mcp-server/package.json mcp-server/server.js ./
CMD ["node", "server.js"]
