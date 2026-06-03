import 'dotenv/config';
import { prisma } from '../lib/db.js';
import { ensureAdminBootstrap } from '../lib/user-service.js';

async function main() {
  const user = await ensureAdminBootstrap();
  console.log(`Da khoi tao admin: ${user.username}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
