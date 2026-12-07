# Bug reports: Django Oscar shop

7 problems from a 3-day town test (score 49/100). Each section below is ready to paste into a new issue: the first line is the title.

## "Sign up" fails at "Click "Register"": the page answered HTTP 500 (POST /en-gb/accounts/login/)

**How often:** 28 of 47 tries of "Sign up" (60%), for 28 residents. First seen on day 1, 08:00 of a 3-day town test.
**Who hit it first:** Chloe Patel, Impatient on a phone (shopper), account `chloe.patel.11@example.com`.

### Steps to reproduce

1. Open /en-gb/accounts/login/
2. **Fill in the Register form**: Fill in Email address: "chloe.patel.11@example.com", Password: "Town-11-pass1!", Confirm password: "Town-11-pass1!" on /en-gb/accounts/login/
3. Click "Register" on /en-gb/accounts/login/ ❌ → the page answered HTTP 500 (POST /en-gb/accounts/login/)

### Expected

"Click "Register"" works and the journey "Sign up" carries on.

### What happened

the page answered HTTP 500 (POST /en-gb/accounts/login/) (on /en-gb/accounts/login/)

![What Chloe saw](bug-screenshots/bug-1.jpg)

### Repeat the whole run

The same seed gives the same residents doing the same things:

```bash
npx town-tester run "town-test/shop.ts" --days 3 --seed 42 --start 2026-12-08
```

<sub>Found by town-tester · Django Oscar shop · fingerprint 91a6-9c07-c254</sub>

---

## "Buy a book" fails at "Click "Add to basket"": the page answered HTTP 500 (POST /en-gb/basket/add/:id/)

**How often:** 3 of 26 tries of "Buy a book" (12%), for 3 residents. First seen on day 1, 18:00 of a 3-day town test.
**Who hit it first:** Mariam Johansson, Patient and careful on a computer (shopper), account `mariam.johansson.74@example.com`.

### Steps to reproduce

1. Start as a user who has already done: "Sign up".
2. Open /en-gb/accounts/login/
3. **Open a book**: Open /en-gb/catalogue/neuromancer_13/
4. Click "Add to basket" on /en-gb/catalogue/neuromancer_13/ ❌ → the page answered HTTP 500 (POST /en-gb/basket/add/:id/)

### Expected

"Click "Add to basket"" works and the journey "Buy a book" carries on.

### What happened

the page answered HTTP 500 (POST /en-gb/basket/add/:id/) (on /en-gb/catalogue/neuromancer_13/)

![What Mariam saw](bug-screenshots/bug-2.jpg)

### Repeat the whole run

The same seed gives the same residents doing the same things:

```bash
npx town-tester run "town-test/shop.ts" --days 3 --seed 42 --start 2026-12-08
```

<sub>Found by town-tester · Django Oscar shop · fingerprint 91a6-9c07-c254</sub>

---

## "Buy a book" fails at "Open /en-gb/accounts/login/": gave up waiting (3.2 s)

**How often:** 3 of 26 tries of "Buy a book" (12%), for 3 residents. First seen on day 2, 14:00 of a 3-day town test.
**Who hit it first:** Leo Ibrahim, Impatient on a computer (shopper), account `leo.ibrahim.40@example.com`.

### Steps to reproduce

1. Start as a user who has already done: "Sign up", "Search for a book".
2. Open /en-gb/accounts/login/ ❌ → gave up waiting (3.2 s)

### Expected

"Open /en-gb/accounts/login/" works and the journey "Buy a book" carries on.

### What happened

gave up waiting (3.2 s) (on /en-gb/catalogue/)

![What Leo saw](bug-screenshots/bug-3.jpg)

### Repeat the whole run

The same seed gives the same residents doing the same things:

```bash
npx town-tester run "town-test/shop.ts" --days 3 --seed 42 --start 2026-12-08
```

<sub>Found by town-tester · Django Oscar shop · fingerprint 91a6-9c07-c254</sub>

---

## "Buy a book" fails at "Continue to payment": the page said: "Oops! We found some errors - please check the error message

**How often:** 2 of 26 tries of "Buy a book" (8%), for 1 resident. First seen on day 2, 14:00 of a 3-day town test.
**Who hit it first:** Liam Sato, Not good with technology on a phone (shopper), account `liam.sato.88@example.com`.

### Steps to reproduce

1. Start as a user who has already done: "Sign up", "Buy a book".
2. Open /en-gb/accounts/login/
3. **Open a book**: Open /en-gb/catalogue/i-robot_16/
4. Click "Add to basket" on /en-gb/catalogue/i-robot_16/
5. **Open the basket**: Open /en-gb/basket/
6. Click "Proceed to checkout" on /en-gb/basket/
7. **Fill in the delivery address**: Fill in First name: "Liam", Last name: "Sato", First line of address: "53 Market Street", City: "York", Post/Zip-code: "LS1 4AP" on /en-gb/checkout/shipping-address/
8. **Continue to payment**: Click "Continue" on /en-gb/checkout/shipping-address/ ❌ → the page said: "Oops! We found some errors - please check the error messages below and try again" and "The postcode 'LS1 4AP' is not valid for Afghanistan"

### Expected

"Continue to payment" works and the journey "Buy a book" carries on.

### What happened

the page said: "Oops! We found some errors - please check the error messages below and try again" and "The postcode 'LS1 4AP' is not valid for Afghanistan" (on /en-gb/checkout/shipping-address/)

![What Liam saw](bug-screenshots/bug-4.jpg)

### Repeat the whole run

The same seed gives the same residents doing the same things:

```bash
npx town-tester run "town-test/shop.ts" --days 3 --seed 42 --start 2026-12-08
```

<sub>Found by town-tester · Django Oscar shop · fingerprint 91a6-9c07-c254</sub>

---

## "Buy a book" fails at "Open a book": the page answered HTTP 500 (GET /en-gb/catalogue/the-moon-is-a-harsh-mistress_17/)

**How often:** 1 of 26 tries of "Buy a book" (4%), for 1 resident. First seen on day 1, 11:00 of a 3-day town test.
**Who hit it first:** Leo Ibrahim, Impatient on a computer (shopper), account `leo.ibrahim.40@example.com`.

### Steps to reproduce

1. Start as a user who has already done: "Sign up".
2. Open /en-gb/accounts/login/
3. **Open a book**: Open /en-gb/catalogue/the-moon-is-a-harsh-mistress_17/ ❌ → the page answered HTTP 500 (GET /en-gb/catalogue/the-moon-is-a-harsh-mistress_17/)

### Expected

"Open a book" works and the journey "Buy a book" carries on.

### What happened

the page answered HTTP 500 (GET /en-gb/catalogue/the-moon-is-a-harsh-mistress_17/) (on /en-gb/catalogue/the-moon-is-a-harsh-mistress_17/)

![What Leo saw](bug-screenshots/bug-5.jpg)

### Repeat the whole run

The same seed gives the same residents doing the same things:

```bash
npx town-tester run "town-test/shop.ts" --days 3 --seed 42 --start 2026-12-08
```

<sub>Found by town-tester · Django Oscar shop · fingerprint 91a6-9c07-c254</sub>

---

## "Search for a book" fails at "Open /en-gb/catalogue/": gave up waiting (3.3 s)

**How often:** 1 of 25 tries of "Search for a book" (4%), for 1 resident. First seen on day 2, 15:00 of a 3-day town test.
**Who hit it first:** Kenji Brown, Impatient on a phone (shopper), account `kenji.brown.81@example.com`.

### Steps to reproduce

1. Start as a user who has already done: "Sign up", "Search for a book".
2. Open /en-gb/catalogue/ ❌ → gave up waiting (3.3 s)

### Expected

"Open /en-gb/catalogue/" works and the journey "Search for a book" carries on.

### What happened

gave up waiting (3.3 s) (on /en-gb/catalogue/)

![What Kenji saw](bug-screenshots/bug-6.jpg)

### Repeat the whole run

The same seed gives the same residents doing the same things:

```bash
npx town-tester run "town-test/shop.ts" --days 3 --seed 42 --start 2026-12-08
```

<sub>Found by town-tester · Django Oscar shop · fingerprint 91a6-9c07-c254</sub>

---

## "Save to wish list" fails at "Click "Add to wish list"": the page answered HTTP 500 (POST /en-gb/accounts/wishlists/add/

**How often:** 1 of 8 tries of "Save to wish list" (13%), for 1 resident. First seen on day 2, 15:00 of a 3-day town test.
**Who hit it first:** Omar Novak, Patient and careful on a computer (shopper), account `omar.novak.60@example.com`.

### Steps to reproduce

1. Start as a user who has already done: "Sign up".
2. Open /en-gb/accounts/login/
3. **Open a book**: Open /en-gb/catalogue/the-hitchhikers-guide-to-the-galaxy_15/
4. Click "Add to wish list" on /en-gb/catalogue/the-hitchhikers-guide-to-the-galaxy_15/ ❌ → the page answered HTTP 500 (POST /en-gb/accounts/wishlists/add/:id/)

### Expected

"Click "Add to wish list"" works and the journey "Save to wish list" carries on.

### What happened

the page answered HTTP 500 (POST /en-gb/accounts/wishlists/add/:id/) (on /en-gb/catalogue/the-hitchhikers-guide-to-the-galaxy_15/)

![What Omar saw](bug-screenshots/bug-7.jpg)

### Repeat the whole run

The same seed gives the same residents doing the same things:

```bash
npx town-tester run "town-test/shop.ts" --days 3 --seed 42 --start 2026-12-08
```

<sub>Found by town-tester · Django Oscar shop · fingerprint 91a6-9c07-c254</sub>
