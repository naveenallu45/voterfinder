import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "python-services/**",
      "storage/**",
      ".next/**",
      "node_modules/**",
      "scripts/**",
      ".npm-cache/**",
      ".prisma-cache/**",
      ".prisma-engines/**",
    ],
  },

];

export default eslintConfig;
