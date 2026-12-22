FROM node:22-alpine

WORKDIR /app

COPY package.json LICENSE README.md ./
COPY bin ./bin
COPY src ./src
COPY data ./data

USER node

ENTRYPOINT ["node", "bin/cli.js", "mcp"]
