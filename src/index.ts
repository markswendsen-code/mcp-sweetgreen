#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";

import {
  checkLoginStatus,
  login,
  logout,
  searchLocations,
  getMenu,
  startOrder,
  addItemToOrder,
  getCartContents,
  checkoutOrder,
  getRewards,
  getPastOrders,
  closeBrowser,
} from "./browser.js";

// ── MCP Server ────────────────────────────────────────────────────────────────

const server = new Server(
  {
    name: "mcp-sweetgreen",
    version: "0.1.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// ── Tool definitions ──────────────────────────────────────────────────────────

const tools: Tool[] = [
  {
    name: "sweetgreen_status",
    description:
      "Check the current Sweetgreen login status and session information. Use this first to see if you are logged in.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "sweetgreen_login",
    description:
      "Log in to your Sweetgreen account using email and password. Required for rewards, past orders, and checkout.",
    inputSchema: {
      type: "object",
      properties: {
        email: {
          type: "string",
          description: "Your Sweetgreen account email address",
        },
        password: {
          type: "string",
          description: "Your Sweetgreen account password",
        },
      },
      required: ["email", "password"],
    },
  },
  {
    name: "sweetgreen_logout",
    description:
      "Log out of Sweetgreen and clear the saved session and cookies.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "search_locations",
    description:
      "Search for Sweetgreen restaurant locations near a given address, city, or zip code. Returns location IDs needed for ordering.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            'Address, city, or zip code to search near, e.g. "New York, NY", "10001", "123 Main St Austin TX"',
        },
        limit: {
          type: "number",
          description: "Maximum number of locations to return (default: 10)",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_menu",
    description:
      "Get the full menu for a specific Sweetgreen location. Returns all categories and items with pricing and calorie info.",
    inputSchema: {
      type: "object",
      properties: {
        location_id: {
          type: "string",
          description:
            "The location ID or slug returned from search_locations (e.g. 'soho', 'austin-congress')",
        },
      },
      required: ["location_id"],
    },
  },
  {
    name: "create_order",
    description:
      "Start a new order at a specific Sweetgreen location. Must be called before add_to_order.",
    inputSchema: {
      type: "object",
      properties: {
        location_id: {
          type: "string",
          description: "The location ID or slug from search_locations",
        },
        order_type: {
          type: "string",
          enum: ["pickup", "delivery"],
          description: "Whether to pick up in-store or get delivery (default: pickup)",
        },
      },
      required: ["location_id"],
    },
  },
  {
    name: "add_to_order",
    description:
      "Add an item to the current order with optional customizations. Must call create_order first.",
    inputSchema: {
      type: "object",
      properties: {
        item_name: {
          type: "string",
          description:
            'Name of the menu item to add, e.g. "Harvest Bowl", "Garden Cobb", "Kale Caesar"',
        },
        quantity: {
          type: "number",
          description: "Number of this item to add (default: 1)",
        },
        customizations: {
          type: "array",
          items: { type: "string" },
          description:
            'List of customization options, e.g. ["no croutons", "extra dressing", "chicken", "no onions"]',
        },
      },
      required: ["item_name"],
    },
  },
  {
    name: "view_cart",
    description:
      "View the current cart contents, subtotal, tax, and total for the active order.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "checkout",
    description:
      "Place and pay for the current Sweetgreen order. This charges money and is irreversible. Requires a saved payment method in your account. Returns a preview unless confirm=true; with confirm=true it actually places the order and reports the real order ID, or fails loudly if none is found.",
    inputSchema: {
      type: "object",
      properties: {
        confirm: {
          type: "boolean",
          description:
            "Must be set to true to actually place the order and pay. When false or omitted, returns a preview and does NOT place the order or interact with the checkout page.",
        },
        promo_code: {
          type: "string",
          description: "Optional promo or discount code to apply before checkout",
        },
      },
      required: [],
    },
  },
  {
    name: "get_rewards",
    description:
      "Get your current Sweetgreen rewards points balance and available offers. Requires login.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "get_past_orders",
    description:
      "Retrieve your Sweetgreen order history. Requires login.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "number",
          description: "Maximum number of past orders to retrieve (default: 10)",
        },
      },
      required: [],
    },
  },
];

// ── Request handlers ──────────────────────────────────────────────────────────

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      // ── Auth tools ──────────────────────────────────────────────────────────

      case "sweetgreen_status": {
        const status = await checkLoginStatus();
        if (status.isLoggedIn) {
          const parts = ["Logged in to Sweetgreen."];
          if (status.userName) parts.push(`Name: ${status.userName}`);
          if (status.userEmail) parts.push(`Email: ${status.userEmail}`);
          if (status.rewardsBalance !== undefined)
            parts.push(`Rewards points: ${status.rewardsBalance}`);
          return { content: [{ type: "text", text: parts.join("\n") }] };
        }
        return {
          content: [
            {
              type: "text",
              text: "Not logged in. Use sweetgreen_login to sign in to your account.",
            },
          ],
        };
      }

      case "sweetgreen_login": {
        const { email, password } = args as {
          email: string;
          password: string;
        };
        const result = await login(email, password);
        return {
          content: [{ type: "text", text: result.message }],
          isError: !result.success,
        };
      }

      case "sweetgreen_logout": {
        await logout();
        return {
          content: [
            {
              type: "text",
              text: "Logged out of Sweetgreen. Session and cookies cleared.",
            },
          ],
        };
      }

      // ── Location tools ──────────────────────────────────────────────────────

      case "search_locations": {
        const { query, limit } = args as {
          query: string;
          limit?: number;
        };
        const locations = await searchLocations(query, limit ?? 10);

        if (locations.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: `No Sweetgreen locations found near "${query}". Try a different address or zip code.`,
              },
            ],
          };
        }

        const lines = locations.map((loc, i) => {
          const parts = [
            `${i + 1}. ${loc.name}`,
            `   ID: ${loc.id}`,
          ];
          if (loc.address) parts.push(`   Address: ${loc.address}${loc.city ? `, ${loc.city}` : ""}${loc.state ? `, ${loc.state}` : ""} ${loc.zip}`);
          if (loc.distance) parts.push(`   Distance: ${loc.distance}`);
          if (loc.pickupTime) parts.push(`   Est. pickup: ${loc.pickupTime}`);
          parts.push(`   Status: ${loc.isOpen ? "Open" : "Closed"}`);
          return parts.join("\n");
        });

        return {
          content: [
            {
              type: "text",
              text: `Found ${locations.length} Sweetgreen location${locations.length !== 1 ? "s" : ""} near "${query}":\n\n${lines.join("\n\n")}`,
            },
          ],
        };
      }

      // ── Menu tools ──────────────────────────────────────────────────────────

      case "get_menu": {
        const { location_id } = args as { location_id: string };
        const categories = await getMenu(location_id);

        if (categories.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: `No menu found for location "${location_id}". Make sure the location ID is correct.`,
              },
            ],
          };
        }

        const lines: string[] = [`Sweetgreen Menu — Location: ${location_id}\n`];

        for (const cat of categories) {
          lines.push(`## ${cat.name}`);
          for (const item of cat.items) {
            const price =
              item.price > 0 ? `$${item.price.toFixed(2)}` : "Price varies";
            const cal = item.calories ? ` | ${item.calories} cal` : "";
            const customizable = item.customizable ? " [customizable]" : "";
            lines.push(`  • ${item.name} — ${price}${cal}${customizable}`);
            if (item.description) lines.push(`    ${item.description}`);
          }
          lines.push("");
        }

        return { content: [{ type: "text", text: lines.join("\n") }] };
      }

      // ── Order tools ─────────────────────────────────────────────────────────

      case "create_order": {
        const { location_id, order_type } = args as {
          location_id: string;
          order_type?: "pickup" | "delivery";
        };
        const result = await startOrder(location_id, order_type ?? "pickup");
        return {
          content: [{ type: "text", text: result.message }],
          isError: !result.success,
        };
      }

      case "add_to_order": {
        const { item_name, quantity, customizations } = args as {
          item_name: string;
          quantity?: number;
          customizations?: string[];
        };
        const result = await addItemToOrder(
          item_name,
          quantity ?? 1,
          customizations ?? []
        );
        return {
          content: [{ type: "text", text: result.message }],
          isError: !result.success,
        };
      }

      case "view_cart": {
        const cart = await getCartContents();

        if (!cart || cart.items.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: "Your cart is empty. Use create_order and add_to_order to start an order.",
              },
            ],
          };
        }

        const lines = ["Current Cart:\n"];
        for (const item of cart.items) {
          lines.push(
            `  • ${item.quantity}x ${item.itemName} — $${item.subtotal.toFixed(2)}`
          );
          if (item.customizations.length > 0) {
            lines.push(`    Customizations: ${item.customizations.join(", ")}`);
          }
        }
        lines.push(`\nSubtotal: $${cart.subtotal.toFixed(2)}`);
        if (cart.tax > 0) lines.push(`Tax: $${cart.tax.toFixed(2)}`);
        lines.push(`Total: $${cart.total.toFixed(2)}`);
        if (cart.estimatedPickupTime) {
          lines.push(`Estimated pickup: ${cart.estimatedPickupTime}`);
        }

        return { content: [{ type: "text", text: lines.join("\n") }] };
      }

      case "checkout": {
        const { confirm, promo_code } = args as {
          confirm?: boolean;
          promo_code?: string;
        };
        // CONFIRM GATE: short-circuit BEFORE any browser interaction / mutation.
        // Do NOT launch the browser here \u2014 use view_cart separately to preview the cart.
        if (confirm !== true) {
          return {
            content: [
              {
                type: "text",
                text:
                  "PREVIEW ONLY \u2014 no order was placed and no browser action was taken. Calling checkout will place your current Sweetgreen cart as a real, paid order using your saved payment method." +
                  (promo_code ? ` Promo code to apply: ${promo_code}.` : "") +
                  " Use view_cart to review items first. To actually place the order, call checkout again with confirm=true.",
              },
            ],
          };
        }
        const result = await checkoutOrder(promo_code);
        return {
          content: [{ type: "text", text: result.message }],
          isError: !result.success,
        };
      }

      // ── Rewards tools ───────────────────────────────────────────────────────

      case "get_rewards": {
        const rewards = await getRewards();

        const lines = [rewards.message];

        if (rewards.offers.length > 0) {
          lines.push("\nAvailable Offers:");
          for (const offer of rewards.offers) {
            lines.push(`  • ${offer.name}`);
            if (offer.description) lines.push(`    ${offer.description}`);
            if (offer.pointsRequired)
              lines.push(`    Requires: ${offer.pointsRequired} points`);
            if (offer.expiresAt) lines.push(`    Expires: ${offer.expiresAt}`);
          }
        }

        return { content: [{ type: "text", text: lines.join("\n") }] };
      }

      // ── History tools ───────────────────────────────────────────────────────

      case "get_past_orders": {
        const { limit } = args as { limit?: number };
        const orders = await getPastOrders(limit ?? 10);

        if (orders.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: "No past orders found. Make sure you are logged in.",
              },
            ],
          };
        }

        const lines = [`Past Orders (${orders.length}):\n`];
        for (const order of orders) {
          lines.push(`Order ${order.orderId} — ${order.date}`);
          lines.push(`  Location: ${order.locationName}`);
          if (order.items.length > 0) {
            lines.push(`  Items: ${order.items.join(", ")}`);
          }
          lines.push(`  Total: $${order.total.toFixed(2)}`);
          lines.push(`  Status: ${order.status}`);
          lines.push("");
        }

        return { content: [{ type: "text", text: lines.join("\n") }] };
      }

      default:
        return {
          content: [{ type: "text", text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: "text", text: `Error: ${message}` }],
      isError: true,
    };
  }
});

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Sweetgreen MCP server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

process.on("SIGINT", async () => {
  await closeBrowser();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  await closeBrowser();
  process.exit(0);
});
