FROM node:22-alpine

WORKDIR /app

COPY server.mjs /app/server.mjs

ENV PORT=3000
ENV MOCK_TARGET_STATE_DIR=/artifacts/target-app/mock-target-state

EXPOSE 3000

CMD ["node", "server.mjs"]
