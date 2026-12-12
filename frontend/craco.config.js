const path = require("path");
require("dotenv").config();

const enableHealthCheck = process.env.ENABLE_HEALTH_CHECK === "true";
const healthPlugin = enableHealthCheck
  ? new (require("./plugins/health-check/webpack-health-plugin"))()
  : null;

module.exports = {
  eslint: {
    configure: {
      extends: ["plugin:react-hooks/recommended"],
      rules: {
        "react-hooks/rules-of-hooks": "error",
        "react-hooks/exhaustive-deps": "warn",
      },
    },
  },
  webpack: {
    alias: { "@": path.resolve(__dirname, "src") },
    configure: (config) => {
      config.watchOptions = {
        ...config.watchOptions,
        ignored: ["**/node_modules/**", "**/.git/**", "**/build/**", "**/dist/**", "**/coverage/**", "**/public/**"],
      };
      if (healthPlugin) config.plugins.push(healthPlugin);
      return config;
    },
  },
};
