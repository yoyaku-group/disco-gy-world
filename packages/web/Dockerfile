# --- build stage ---
FROM node:22-alpine AS build
WORKDIR /repo/packages/web
COPY packages/web/package*.json ./
RUN npm ci
COPY packages/web ./
RUN npm run build

# --- serve stage ---
FROM nginx:alpine
COPY packages/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/packages/web/dist /usr/share/nginx/html
EXPOSE 80
