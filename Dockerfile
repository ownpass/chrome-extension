FROM node:24-alpine
WORKDIR /repo/chrome-extension
# git fetches @ownpass/design-system and @ownpass/web-core, which are installed from tags of their repositories.
RUN apk add --no-cache git
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
CMD ["npm", "run", "build"]
