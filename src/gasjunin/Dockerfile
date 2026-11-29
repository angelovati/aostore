FROM node:22-alpine
RUN apk add --no-cache tzdata
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data TZ=America/Argentina/Buenos_Aires
COPY package.json package-lock.json ./
# The optional native canvas package of pdfjs is only needed to render pages, not to read text
RUN npm ci --omit=dev --omit=optional && npm cache clean --force
COPY server.js ./
COPY lib ./lib
COPY public ./public
USER node
EXPOSE 3000
# Start node directly, not through the base image's shell entrypoint: a shell
# replaces PWD (the password variable) with the current directory.
ENTRYPOINT ["node", "server.js"]
CMD []
