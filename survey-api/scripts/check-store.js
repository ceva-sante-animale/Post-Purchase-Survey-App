// Checks that the survey API can get an Admin API token for a store and read its orders.
// Usage: npm run check-store -w survey-api -- dev02-eu-ceva.myshopify.com
// Reads SHOPIFY_API_KEY and SHOPIFY_API_SECRET from survey-api/.dev.vars.
import {ADMIN_API_VERSION, getAdminToken} from '../src/shopify.js';

const shop = process.argv[2];
if (!/^[a-z0-9-]+\.myshopify\.com$/.test(shop || '')) {
  console.error('Usage: npm run check-store -w survey-api -- <store>.myshopify.com');
  process.exit(1);
}

try {
  const token = await getAdminToken(shop, process.env);
  const res = await fetch(`https://${shop}/admin/api/${ADMIN_API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Shopify-Access-Token': token},
    body: JSON.stringify({query: '{ shop { name } orders(first: 1, reverse: true) { nodes { name createdAt } } }'}),
  });
  const {data, errors} = await res.json();
  if (errors) throw new Error(JSON.stringify(errors));
  console.log(`OK ${data.shop.name}: token works, latest order ${data.orders.nodes[0]?.name ?? '(none)'}`);
} catch (error) {
  console.error(`FAILED ${shop}: ${error.message}`);
  process.exit(1);
}
