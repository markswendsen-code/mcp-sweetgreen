import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import {
  saveCookies,
  loadCookies,
  saveSessionInfo,
  loadSessionInfo,
  clearAuthData,
} from "./auth.js";

const BASE_URL = "https://www.sweetgreen.com";

// ── Singleton browser state ───────────────────────────────────────────────────

let browser: Browser | null = null;
let context: BrowserContext | null = null;
let page: Page | null = null;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface Location {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone?: string;
  isOpen: boolean;
  hours?: string;
  distance?: string;
  pickupTime?: string;
  restaurantSlug?: string;
}

export interface MenuCategory {
  id: string;
  name: string;
  items: MenuItem[];
}

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  calories?: number;
  category: string;
  customizable: boolean;
  ingredients?: string[];
  allergens?: string[];
  imageUrl?: string;
}

export interface CustomizationOption {
  category: string;
  name: string;
  priceModifier: number;
  calories?: number;
}

export interface OrderItem {
  itemId: string;
  itemName: string;
  quantity: number;
  price: number;
  customizations: string[];
  subtotal: number;
}

export interface Order {
  locationId: string;
  locationName: string;
  items: OrderItem[];
  subtotal: number;
  tax: number;
  total: number;
  estimatedPickupTime?: string;
}

export interface Reward {
  id: string;
  name: string;
  description: string;
  pointsRequired?: number;
  expiresAt?: string;
  isApplicable: boolean;
}

export interface PastOrder {
  orderId: string;
  date: string;
  locationName: string;
  items: string[];
  total: number;
  status: string;
}

export interface CheckoutResult {
  success: boolean;
  orderId?: string;
  estimatedPickupTime?: string;
  total?: number;
  message: string;
}

// ── Browser management ────────────────────────────────────────────────────────

async function getBrowser(): Promise<{
  browser: Browser;
  context: BrowserContext;
  page: Page;
}> {
  if (!browser || !context || !page) {
    browser = await chromium.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-blink-features=AutomationControlled",
        "--disable-infobars",
        "--disable-dev-shm-usage",
        "--disable-accelerated-2d-canvas",
        "--no-first-run",
        "--no-zygote",
        "--disable-gpu",
        "--window-size=1280,800",
      ],
    });

    context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      viewport: { width: 1280, height: 800 },
      locale: "en-US",
      extraHTTPHeaders: {
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    // Stealth: mask webdriver flag
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => false });
      // Mask automation indicators
      (window as unknown as Record<string, unknown>)["chrome"] = {
        runtime: {},
      };
      Object.defineProperty(navigator, "plugins", {
        get: () => [1, 2, 3, 4, 5],
      });
      Object.defineProperty(navigator, "languages", {
        get: () => ["en-US", "en"],
      });
    });

    // Load saved cookies for session persistence
    await loadCookies(context);

    page = await context.newPage();

    // Block unnecessary resources to speed up automation
    await page.route(
      "**/*.{png,jpg,jpeg,gif,webp,svg,woff,woff2,ttf,otf}",
      (route) => route.abort()
    );
    await page.route("**/{analytics,tracking,ads,gtm}/**", (route) =>
      route.abort()
    );
  }
  return { browser, context, page };
}

export async function closeBrowser(): Promise<void> {
  if (context) {
    await saveCookies(context);
  }
  if (browser) {
    await browser.close();
    browser = null;
    context = null;
    page = null;
  }
}

// ── Auth ──────────────────────────────────────────────────────────────────────

export async function checkLoginStatus(): Promise<{
  isLoggedIn: boolean;
  userEmail?: string;
  userName?: string;
  rewardsBalance?: number;
}> {
  const { page, context } = await getBrowser();

  try {
    await page.goto(`${BASE_URL}/account`, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    await page.waitForTimeout(2000);

    const currentUrl = page.url();

    // If redirected to login/sign-in, we're not logged in
    if (
      currentUrl.includes("/sign-in") ||
      currentUrl.includes("/login") ||
      currentUrl.includes("/auth")
    ) {
      return { isLoggedIn: false };
    }

    // Try to extract user info from the account page
    let userName: string | undefined;
    let userEmail: string | undefined;
    let rewardsBalance: number | undefined;

    try {
      const nameEl = await page.$(
        '[data-testid="user-name"], .account-name, h1.name, [class*="userName"]'
      );
      if (nameEl) {
        userName = (await nameEl.textContent()) ?? undefined;
        userName = userName?.trim();
      }
    } catch {
      // ignore
    }

    try {
      const rewardsEl = await page.$(
        '[data-testid="rewards-points"], [class*="points"], [class*="rewards"]'
      );
      if (rewardsEl) {
        const text = await rewardsEl.textContent();
        const match = text?.match(/(\d+)\s*(points?|pts?)/i);
        if (match) rewardsBalance = parseInt(match[1], 10);
      }
    } catch {
      // ignore
    }

    const session = loadSessionInfo();
    if (session) {
      userEmail = session.userEmail;
      if (!userName && session.userName) userName = session.userName;
    }

    saveSessionInfo({
      isLoggedIn: true,
      userEmail,
      userName,
      rewardsBalance,
      lastUpdated: new Date().toISOString(),
    });

    return { isLoggedIn: true, userEmail, userName, rewardsBalance };
  } catch {
    return { isLoggedIn: false };
  }
}

export async function login(
  email: string,
  password: string
): Promise<{ success: boolean; message: string }> {
  const { page, context } = await getBrowser();

  try {
    await page.goto(`${BASE_URL}/sign-in`, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    await page.waitForTimeout(1500);

    // Fill email
    await page.fill(
      'input[type="email"], input[name="email"], input[placeholder*="email" i], #email',
      email
    );
    await page.waitForTimeout(500);

    // Fill password
    await page.fill(
      'input[type="password"], input[name="password"], #password',
      password
    );
    await page.waitForTimeout(500);

    // Submit
    await page.click(
      'button[type="submit"], button:has-text("Sign In"), button:has-text("Log In"), button:has-text("Continue")'
    );
    await page.waitForTimeout(3000);

    const currentUrl = page.url();
    const loginFailed =
      currentUrl.includes("/sign-in") || currentUrl.includes("/login");

    if (!loginFailed) {
      await saveCookies(context);
      saveSessionInfo({
        isLoggedIn: true,
        userEmail: email,
        lastUpdated: new Date().toISOString(),
      });
      return { success: true, message: `Successfully logged in as ${email}` };
    }

    // Check for error message
    const errorEl = await page.$(
      '[class*="error"], [class*="Error"], [role="alert"]'
    );
    const errorText = errorEl ? await errorEl.textContent() : null;

    return {
      success: false,
      message: errorText?.trim() || "Login failed. Check your credentials.",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, message: `Login error: ${message}` };
  }
}

export async function logout(): Promise<void> {
  clearAuthData();
  if (context) {
    await context.clearCookies();
  }
  saveSessionInfo({
    isLoggedIn: false,
    lastUpdated: new Date().toISOString(),
  });
}

// ── Locations ─────────────────────────────────────────────────────────────────

export async function searchLocations(
  query: string,
  limit = 10
): Promise<Location[]> {
  const { page } = await getBrowser();

  try {
    // Use Sweetgreen's location search API
    const searchUrl = `${BASE_URL}/api/restaurants/near?search=${encodeURIComponent(query)}&limit=${limit}`;

    const response = await page.evaluate(async (url: string) => {
      const res = await fetch(url, {
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        credentials: "include",
      });
      if (!res.ok) return null;
      return res.json() as Promise<Record<string, unknown>>;
    }, searchUrl) as Record<string, unknown> | null;

    if (response && Array.isArray((response as Record<string, unknown>).restaurants ?? (response as Record<string, unknown>).data ?? response)) {
      const r = response as Record<string, unknown>;
      const restaurants = (r.restaurants ?? r.data ?? response) as Record<string, unknown>[];
      return restaurants.slice(0, limit).map(
        (r: Record<string, unknown>): Location => ({
          id: String(r.id ?? r.restaurant_id ?? ""),
          name: String(r.name ?? ""),
          address: String(r.address ?? r.street_address ?? ""),
          city: String(r.city ?? ""),
          state: String(r.state ?? ""),
          zip: String(r.zip ?? r.zip_code ?? ""),
          phone: r.phone ? String(r.phone) : undefined,
          isOpen: Boolean(r.is_open ?? r.open ?? true),
          hours: r.hours ? String(r.hours) : undefined,
          distance: r.distance ? `${r.distance} mi` : undefined,
          pickupTime: r.pickup_time ?? r.estimated_pickup_time
            ? String(r.pickup_time ?? r.estimated_pickup_time)
            : undefined,
          restaurantSlug: String(r.slug ?? r.restaurant_slug ?? r.id ?? ""),
        })
      );
    }

    // Fallback: navigate to the find page and scrape
    await page.goto(`${BASE_URL}/find?address=${encodeURIComponent(query)}`, {
      waitUntil: "domcontentloaded",
      timeout: 15000,
    });
    await page.waitForTimeout(3000);

    const locations = await page.evaluate(() => {
      const results: Location[] = [];
      const cards = document.querySelectorAll(
        '[data-testid="restaurant-card"], [class*="restaurantCard"], [class*="location-card"]'
      );

      cards.forEach((card) => {
        const nameEl = card.querySelector(
          '[data-testid="restaurant-name"], h2, h3, [class*="name"]'
        );
        const addressEl = card.querySelector(
          '[data-testid="restaurant-address"], [class*="address"]'
        );
        const statusEl = card.querySelector(
          '[data-testid="restaurant-status"], [class*="status"], [class*="open"]'
        );
        const link = card.querySelector("a");

        const name = nameEl?.textContent?.trim() ?? "";
        const address = addressEl?.textContent?.trim() ?? "";
        const isOpen = !statusEl?.textContent?.toLowerCase().includes("closed");
        const href = link?.getAttribute("href") ?? "";
        const slug = href.split("/").pop() ?? "";

        if (name) {
          results.push({
            id: slug,
            name,
            address,
            city: "",
            state: "",
            zip: "",
            isOpen,
            restaurantSlug: slug,
          });
        }
      });

      return results;
    });

    return locations.slice(0, limit);
  } catch (err) {
    throw new Error(
      `Failed to search locations: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

// ── Menu ──────────────────────────────────────────────────────────────────────

export async function getMenu(locationId: string): Promise<MenuCategory[]> {
  const { page } = await getBrowser();

  try {
    // Try API first
    const menuUrl = `${BASE_URL}/api/restaurants/${locationId}/menu`;
    const apiResponse = await page.evaluate(async (url: string) => {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      if (!res.ok) return null;
      return res.json();
    }, menuUrl);

    if (apiResponse) {
      const categories: MenuCategory[] = [];
      const rawCats =
        apiResponse.categories ?? apiResponse.menu?.categories ?? apiResponse.data ?? [];

      for (const cat of rawCats) {
        const items: MenuItem[] = (cat.items ?? cat.products ?? []).map(
          (item: Record<string, unknown>): MenuItem => ({
            id: String(item.id ?? item.product_id ?? ""),
            name: String(item.name ?? ""),
            description: String(item.description ?? ""),
            price:
              typeof item.price === "number"
                ? item.price
                : parseFloat(String(item.price ?? "0").replace(/[^0-9.]/g, "")) || 0,
            calories: item.calories ? Number(item.calories) : undefined,
            category: String(cat.name ?? ""),
            customizable: Boolean(item.customizable ?? item.has_customizations ?? true),
            ingredients: Array.isArray(item.ingredients)
              ? (item.ingredients as string[])
              : undefined,
            allergens: Array.isArray(item.allergens)
              ? (item.allergens as string[])
              : undefined,
          })
        );

        if (items.length > 0) {
          categories.push({
            id: String(cat.id ?? cat.category_id ?? ""),
            name: String(cat.name ?? ""),
            items,
          });
        }
      }

      if (categories.length > 0) return categories;
    }

    // Fallback: navigate to order page and scrape
    await page.goto(`${BASE_URL}/order/${locationId}`, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    await page.waitForTimeout(3000);

    const scraped = await page.evaluate((): MenuCategory[] => {
      const categories: MenuCategory[] = [];

      const categoryEls = document.querySelectorAll(
        '[data-testid="menu-category"], [class*="menuCategory"], section[class*="category"]'
      );

      categoryEls.forEach((catEl) => {
        const catNameEl = catEl.querySelector(
          "h2, h3, [class*=\"categoryName\"], [class*=\"category-name\"]"
        );
        const catName = catNameEl?.textContent?.trim() ?? "Other";
        const items: MenuItem[] = [];

        const itemEls = catEl.querySelectorAll(
          '[data-testid="menu-item"], [class*="menuItem"], [class*="product-card"]'
        );

        itemEls.forEach((itemEl) => {
          const nameEl = itemEl.querySelector(
            "h3, h4, [class*=\"itemName\"], [class*=\"item-name\"]"
          );
          const descEl = itemEl.querySelector(
            "[class*=\"description\"], [class*=\"desc\"], p"
          );
          const priceEl = itemEl.querySelector(
            "[class*=\"price\"], [data-testid*=\"price\"]"
          );
          const calEl = itemEl.querySelector(
            "[class*=\"calorie\"], [class*=\"cal\"]"
          );
          const idAttr =
            itemEl.getAttribute("data-item-id") ??
            itemEl.getAttribute("data-id") ??
            itemEl.getAttribute("id") ??
            "";

          const name = nameEl?.textContent?.trim() ?? "";
          if (!name) return;

          const priceText = priceEl?.textContent?.trim() ?? "0";
          const price =
            parseFloat(priceText.replace(/[^0-9.]/g, "")) || 0;

          const calText = calEl?.textContent?.trim() ?? "";
          const calMatch = calText.match(/(\d+)/);

          items.push({
            id: idAttr || name.toLowerCase().replace(/\s+/g, "-"),
            name,
            description: descEl?.textContent?.trim() ?? "",
            price,
            calories: calMatch ? parseInt(calMatch[1], 10) : undefined,
            category: catName,
            customizable: true,
          });
        });

        if (items.length > 0) {
          categories.push({ id: catName.toLowerCase(), name: catName, items });
        }
      });

      return categories;
    });

    return scraped;
  } catch (err) {
    throw new Error(
      `Failed to get menu: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

// ── Order management ──────────────────────────────────────────────────────────

export async function startOrder(
  locationId: string,
  orderType: "pickup" | "delivery" = "pickup"
): Promise<{
  success: boolean;
  locationName: string;
  message: string;
}> {
  const { page } = await getBrowser();

  try {
    const orderUrl = `${BASE_URL}/order/${locationId}`;
    await page.goto(orderUrl, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    await page.waitForTimeout(2000);

    // Check if we're on the order page
    const currentUrl = page.url();
    if (!currentUrl.includes("/order")) {
      return {
        success: false,
        locationName: "",
        message: `Could not navigate to order page for location ${locationId}`,
      };
    }

    // Try to select order type if options are presented
    if (orderType === "delivery") {
      const deliveryBtn = await page.$(
        'button:has-text("Delivery"), [data-testid="delivery-tab"], [class*="delivery"]'
      );
      if (deliveryBtn) await deliveryBtn.click();
    } else {
      const pickupBtn = await page.$(
        'button:has-text("Pickup"), button:has-text("Pick Up"), [data-testid="pickup-tab"]'
      );
      if (pickupBtn) await pickupBtn.click();
    }

    await page.waitForTimeout(1000);

    // Get location name
    const nameEl = await page.$(
      'h1, [data-testid="restaurant-name"], [class*="restaurantName"]'
    );
    const locationName = nameEl
      ? (await nameEl.textContent())?.trim() ?? locationId
      : locationId;

    return {
      success: true,
      locationName,
      message: `Started ${orderType} order at ${locationName}. Use add_to_order to add items.`,
    };
  } catch (err) {
    throw new Error(
      `Failed to start order: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export async function addItemToOrder(
  itemName: string,
  quantity: number,
  customizations: string[]
): Promise<{
  success: boolean;
  itemName: string;
  price: number;
  message: string;
}> {
  const { page } = await getBrowser();

  try {
    // Find the item on the current page
    const itemSelector = `[data-testid="menu-item"], [class*="menuItem"], [class*="product-card"]`;
    const items = await page.$$(itemSelector);

    let targetItem = null;
    for (const item of items) {
      const nameEl = await item.$("h3, h4, [class*=\"itemName\"]");
      const name = nameEl ? (await nameEl.textContent())?.trim() : "";
      if (name?.toLowerCase().includes(itemName.toLowerCase())) {
        targetItem = item;
        break;
      }
    }

    if (!targetItem) {
      return {
        success: false,
        itemName,
        price: 0,
        message: `Item "${itemName}" not found on the current menu page. Make sure you have started an order first.`,
      };
    }

    // Click the item to open customization dialog
    await targetItem.click();
    await page.waitForTimeout(2000);

    // Apply customizations if any
    for (const customization of customizations) {
      const customEl = await page.$(
        `[data-testid="customization-option"]:has-text("${customization}"), label:has-text("${customization}"), button:has-text("${customization}")`
      );
      if (customEl) {
        await customEl.click();
        await page.waitForTimeout(300);
      }
    }

    // Set quantity if > 1
    if (quantity > 1) {
      const qtyInput = await page.$(
        'input[type="number"][name*="quantity"], [data-testid="quantity-input"]'
      );
      if (qtyInput) {
        await qtyInput.fill(String(quantity));
      } else {
        // Try increment button
        const incrementBtn = await page.$(
          'button[aria-label*="increase"], button[aria-label*="increment"], button:has-text("+")'
        );
        for (let i = 1; i < quantity; i++) {
          if (incrementBtn) await incrementBtn.click();
          await page.waitForTimeout(200);
        }
      }
    }

    // Get price before adding
    let price = 0;
    try {
      const priceEl = await page.$(
        '[data-testid="item-price"], [class*="itemPrice"], [class*="price"]'
      );
      if (priceEl) {
        const priceText = await priceEl.textContent();
        price =
          parseFloat(priceText?.replace(/[^0-9.]/g, "") ?? "0") || 0;
      }
    } catch {
      // ignore
    }

    // Add to order
    const addBtn = await page.$(
      'button:has-text("Add to Order"), button:has-text("Add Item"), button[data-testid*="add"], button[class*="addToOrder"]'
    );
    if (!addBtn) {
      return {
        success: false,
        itemName,
        price,
        message: `Could not find "Add to Order" button. The item dialog may not have opened correctly.`,
      };
    }

    await addBtn.click();
    await page.waitForTimeout(2000);

    return {
      success: true,
      itemName,
      price,
      message: `Added ${quantity}x "${itemName}" to order${customizations.length ? ` with: ${customizations.join(", ")}` : ""}. Price: $${price.toFixed(2)}`,
    };
  } catch (err) {
    throw new Error(
      `Failed to add item: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export async function getCartContents(): Promise<Order | null> {
  const { page } = await getBrowser();

  try {
    const cartData = await page.evaluate((): Order | null => {
      const cartEl = document.querySelector(
        '[data-testid="cart"], [class*="cart"], [class*="Cart"]'
      );
      if (!cartEl) return null;

      const items: OrderItem[] = [];
      const itemEls = cartEl.querySelectorAll(
        '[data-testid="cart-item"], [class*="cartItem"], [class*="cart-item"]'
      );

      itemEls.forEach((itemEl) => {
        const nameEl = itemEl.querySelector("[class*=\"name\"], [class*=\"title\"]");
        const priceEl = itemEl.querySelector("[class*=\"price\"]");
        const qtyEl = itemEl.querySelector("[class*=\"quantity\"], [class*=\"qty\"]");

        const name = nameEl?.textContent?.trim() ?? "";
        const price =
          parseFloat(
            priceEl?.textContent?.replace(/[^0-9.]/g, "") ?? "0"
          ) || 0;
        const qty = parseInt(qtyEl?.textContent?.trim() ?? "1", 10) || 1;

        if (name) {
          items.push({
            itemId: name.toLowerCase().replace(/\s+/g, "-"),
            itemName: name,
            quantity: qty,
            price,
            customizations: [],
            subtotal: price * qty,
          });
        }
      });

      const subtotalEl = document.querySelector(
        '[data-testid="cart-subtotal"], [class*="subtotal"]'
      );
      const taxEl = document.querySelector('[data-testid="cart-tax"], [class*="tax"]');
      const totalEl = document.querySelector(
        '[data-testid="cart-total"], [class*="total"]'
      );

      const subtotal =
        parseFloat(
          subtotalEl?.textContent?.replace(/[^0-9.]/g, "") ?? "0"
        ) || 0;
      const tax =
        parseFloat(taxEl?.textContent?.replace(/[^0-9.]/g, "") ?? "0") ||
        0;
      const total =
        parseFloat(
          totalEl?.textContent?.replace(/[^0-9.]/g, "") ?? "0"
        ) || 0;

      return {
        locationId: "",
        locationName: "",
        items,
        subtotal,
        tax,
        total,
      };
    });

    return cartData;
  } catch {
    return null;
  }
}

export async function checkoutOrder(
  promoCode?: string
): Promise<CheckoutResult> {
  const { page, context } = await getBrowser();

  try {
    // Navigate to checkout
    const checkoutBtn = await page.$(
      'button:has-text("Checkout"), a:has-text("Checkout"), button[data-testid*="checkout"]'
    );
    if (!checkoutBtn) {
      return {
        success: false,
        message:
          "Could not find checkout button. Make sure you have items in your cart.",
      };
    }

    await checkoutBtn.click();
    await page.waitForTimeout(3000);

    // Apply promo code if provided
    if (promoCode) {
      const promoInput = await page.$(
        'input[placeholder*="promo" i], input[placeholder*="coupon" i], input[name*="promo" i], input[name*="coupon" i]'
      );
      if (promoInput) {
        await promoInput.fill(promoCode);
        const applyBtn = await page.$(
          'button:has-text("Apply"), button[type="submit"][aria-label*="promo" i]'
        );
        if (applyBtn) {
          await applyBtn.click();
          await page.waitForTimeout(1500);
        }
      }
    }

    // Get order total
    let total: number | undefined;
    try {
      const totalEl = await page.$(
        '[data-testid="order-total"], [class*="orderTotal"], [class*="total"]'
      );
      if (totalEl) {
        const text = await totalEl.textContent();
        total = parseFloat(text?.replace(/[^0-9.]/g, "") ?? "0") || undefined;
      }
    } catch {
      // ignore
    }

    // Get estimated pickup time
    let estimatedPickupTime: string | undefined;
    try {
      const timeEl = await page.$(
        '[data-testid="pickup-time"], [class*="pickupTime"], [class*="estimated"]'
      );
      if (timeEl) {
        estimatedPickupTime = (await timeEl.textContent())?.trim();
      }
    } catch {
      // ignore
    }

    // Place order
    const placeOrderBtn = await page.$(
      'button:has-text("Place Order"), button:has-text("Submit Order"), button[data-testid*="place-order"]'
    );
    if (!placeOrderBtn) {
      return {
        success: false,
        total,
        estimatedPickupTime,
        message:
          "Reached checkout but could not find Place Order button. Payment information may be required.",
      };
    }

    await placeOrderBtn.click();
    await page.waitForTimeout(4000);

    // Check for confirmation
    const confirmationEl = await page.$(
      '[data-testid="order-confirmation"], [class*="confirmation"], [class*="orderConfirmed"]'
    );
    const currentUrl = page.url();
    const isConfirmed =
      confirmationEl !== null ||
      currentUrl.includes("/confirmation") ||
      currentUrl.includes("/order-confirmed");

    if (isConfirmed) {
      // Extract order ID
      let orderId: string | undefined;
      try {
        const orderIdEl = await page.$(
          '[data-testid="order-id"], [class*="orderId"], [class*="order-number"]'
        );
        if (orderIdEl) {
          const text = await orderIdEl.textContent();
          const match = text?.match(/#?(\w+)/);
          if (match) orderId = match[1];
        }
        // Try URL
        if (!orderId) {
          const urlMatch = currentUrl.match(/\/(?:confirmation|order[s]?)\/([^/?]+)/);
          if (urlMatch) orderId = urlMatch[1];
        }
      } catch {
        // ignore
      }

      // Save cookies after successful order
      await saveCookies(context);

      // Only report success if a REAL order ID was found. Never fabricate one.
      if (!orderId) {
        return {
          success: false,
          total,
          estimatedPickupTime,
          message:
            "The checkout page looked like a confirmation, but no real order ID could be read. The order may or may not have been placed \u2014 do NOT assume success; verify in the Sweetgreen app or website before re-trying.",
        };
      }

      return {
        success: true,
        orderId,
        total,
        estimatedPickupTime,
        message: `Order placed successfully! Order ID: ${orderId}${estimatedPickupTime ? ` Estimated pickup: ${estimatedPickupTime}` : ""}`,
      };
    }

    return {
      success: false,
      total,
      message:
        "Order submission may have failed. Check the Sweetgreen app or website to confirm.",
    };
  } catch (err) {
    throw new Error(
      `Checkout failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

// ── Rewards ───────────────────────────────────────────────────────────────────

export async function getRewards(): Promise<{
  points: number;
  offers: Reward[];
  message: string;
}> {
  const { page } = await getBrowser();

  try {
    // Try rewards API
    const rewardsUrl = `${BASE_URL}/api/account/rewards`;
    const apiResponse = await page.evaluate(async (url: string) => {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      if (!res.ok) return null;
      return res.json();
    }, rewardsUrl);

    if (apiResponse) {
      const points =
        apiResponse.points ?? apiResponse.balance ?? apiResponse.rewards_points ?? 0;
      const rawOffers =
        apiResponse.offers ??
        apiResponse.rewards ??
        apiResponse.available_rewards ??
        [];

      const offers: Reward[] = rawOffers.map(
        (o: Record<string, unknown>): Reward => ({
          id: String(o.id ?? ""),
          name: String(o.name ?? o.title ?? ""),
          description: String(o.description ?? ""),
          pointsRequired: o.points_required ? Number(o.points_required) : undefined,
          expiresAt: o.expires_at ? String(o.expires_at) : undefined,
          isApplicable: Boolean(o.is_applicable ?? o.applicable ?? true),
        })
      );

      return {
        points,
        offers,
        message: `You have ${points} Sweetgreen points with ${offers.length} available offer${offers.length !== 1 ? "s" : ""}.`,
      };
    }

    // Fallback: navigate to rewards page
    await page.goto(`${BASE_URL}/rewards`, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    await page.waitForTimeout(2000);

    const currentUrl = page.url();
    if (currentUrl.includes("/sign-in") || currentUrl.includes("/login")) {
      return {
        points: 0,
        offers: [],
        message: "You must be logged in to view rewards.",
      };
    }

    const rewardsData = await page.evaluate((): { points: number; offers: Reward[] } => {
      const pointsEl = document.querySelector(
        '[data-testid="rewards-points"], [class*="pointsBalance"], [class*="points-balance"]'
      );
      const pointsText = pointsEl?.textContent?.trim() ?? "0";
      const pointsMatch = pointsText.match(/(\d+)/);
      const points = pointsMatch ? parseInt(pointsMatch[1], 10) : 0;

      const offers: Reward[] = [];
      const offerEls = document.querySelectorAll(
        '[data-testid="reward-offer"], [class*="rewardCard"], [class*="offer-card"]'
      );

      offerEls.forEach((el) => {
        const nameEl = el.querySelector("h3, h4, [class*=\"title\"], [class*=\"name\"]");
        const descEl = el.querySelector("p, [class*=\"description\"]");
        const name = nameEl?.textContent?.trim() ?? "";
        if (name) {
          offers.push({
            id: name.toLowerCase().replace(/\s+/g, "-"),
            name,
            description: descEl?.textContent?.trim() ?? "",
            isApplicable: true,
          });
        }
      });

      return { points, offers };
    });

    return {
      ...rewardsData,
      message: `You have ${rewardsData.points} Sweetgreen points with ${rewardsData.offers.length} available offer${rewardsData.offers.length !== 1 ? "s" : ""}.`,
    };
  } catch (err) {
    throw new Error(
      `Failed to get rewards: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

// ── Order History ─────────────────────────────────────────────────────────────

export async function getPastOrders(limit = 10): Promise<PastOrder[]> {
  const { page } = await getBrowser();

  try {
    // Try orders API
    const ordersUrl = `${BASE_URL}/api/account/orders?limit=${limit}`;
    const apiResponse = await page.evaluate(async (url: string) => {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      if (!res.ok) return null;
      return res.json();
    }, ordersUrl);

    if (apiResponse) {
      const rawOrders = apiResponse.orders ?? apiResponse.data ?? apiResponse;
      if (Array.isArray(rawOrders)) {
        return rawOrders.slice(0, limit).map(
          (o: Record<string, unknown>): PastOrder => ({
            orderId: String(o.id ?? o.order_id ?? ""),
            date: String(o.created_at ?? o.date ?? o.placed_at ?? ""),
            locationName: String(o.restaurant_name ?? o.location_name ?? o.store ?? ""),
            items: Array.isArray(o.items)
              ? (o.items as Record<string, unknown>[]).map((i) => String(i.name ?? i))
              : [],
            total:
              typeof o.total === "number"
                ? o.total
                : parseFloat(String(o.total ?? "0").replace(/[^0-9.]/g, "")) || 0,
            status: String(o.status ?? "completed"),
          })
        );
      }
    }

    // Fallback: navigate to orders history page
    await page.goto(`${BASE_URL}/account/orders`, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    await page.waitForTimeout(2000);

    const currentUrl = page.url();
    if (currentUrl.includes("/sign-in") || currentUrl.includes("/login")) {
      throw new Error("You must be logged in to view order history.");
    }

    const orders = await page.evaluate((maxOrders: number): PastOrder[] => {
      const results: PastOrder[] = [];
      const orderEls = document.querySelectorAll(
        '[data-testid="order-card"], [class*="orderCard"], [class*="order-card"], [class*="pastOrder"]'
      );

      orderEls.forEach((el) => {
        if (results.length >= maxOrders) return;

        const idEl = el.querySelector("[class*=\"orderId\"], [class*=\"order-id\"]");
        const dateEl = el.querySelector("[class*=\"date\"], time");
        const locationEl = el.querySelector("[class*=\"location\"], [class*=\"restaurant\"]");
        const totalEl = el.querySelector("[class*=\"total\"]");
        const statusEl = el.querySelector("[class*=\"status\"]");

        const itemEls = el.querySelectorAll(
          "[class*=\"item\"], [class*=\"product\"]"
        );
        const items: string[] = [];
        itemEls.forEach((i) => {
          const name = i.textContent?.trim();
          if (name && name.length < 100) items.push(name);
        });

        const total =
          parseFloat(
            totalEl?.textContent?.replace(/[^0-9.]/g, "") ?? "0"
          ) || 0;

        results.push({
          orderId: idEl?.textContent?.trim() ?? String(results.length + 1),
          date: dateEl?.getAttribute("datetime") ?? dateEl?.textContent?.trim() ?? "",
          locationName: locationEl?.textContent?.trim() ?? "",
          items,
          total,
          status: statusEl?.textContent?.trim() ?? "completed",
        });
      });

      return results;
    }, limit);

    return orders;
  } catch (err) {
    throw new Error(
      `Failed to get past orders: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
