import config from './playwright.config.js'
export default { ...config, webServer: config.webServer.map((server) => ({ ...server, timeout: 400_000 })) }
