# Resident ideas: Django Oscar shop

What the residents of the town wished Django Oscar shop did, after using it for 3 simulated days (score 49/100). Ranked by how many residents asked for each one. From the residents' own notes: where they got stuck, waited too long, could not find something or gave up.

## For your AI assistant

Give this file to the AI assistant you build with (Claude Code, Cursor, Copilot, ChatGPT...) and ask:

> Read our code. For each idea below, most votes first: say whether it is worth doing, then write a short plan to build it: the files to change, the steps, how to test it, and how big the change is (small, medium, large). Group ideas that share a fix. Start with the top three.

After building one, run the same town test again with `--compare-to` to see whether the residents are happier.

## Ideas

### 1. Make "Click 'Register'" work every time (in "Sign up")

**28 residents** asked for this (14 everyday users, 13 on a phone, 28 shoppers, aged 22-77). Fix.

> "Honestly, I tried to click 'Register' and it broke: the page answered HTTP 500 (POST /en-gb/accounts/login/)." (Chloe Patel)

Evidence: "Sign up" at "Click "Register"": the page answered HTTP 500 (POST /en-gb/accounts/login/) (28×) (bug report 1 has the exact steps)

### 2. Make "Open /en-gb/accounts/login/" faster, or show that it is working

**3 residents** asked for this (3 impatient, 1 on a phone, 3 shoppers, aged 48-52). Faster.

> "Honestly, I waited so long at 'Open /en-gb/accounts/login/' that I gave up." (Lucia Garcia)

Evidence: "Buy a book" at "Open /en-gb/accounts/login/": gave up waiting (3.2 s) (3×) (bug report 3 has the exact steps)

### 3. Make "Click 'Add to basket'" work every time (in "Buy a book")

**3 residents** asked for this (2 patient and careful, 1 on a phone, 3 shoppers, aged 27-75). Fix.

> "I tried carefully, and I tried to click 'Add to basket' and it broke: the page answered HTTP 500 (POST /en-gb/basket/add/:id/)." (Mariam Johansson)

Evidence: "Buy a book" at "Click "Add to basket"": the page answered HTTP 500 (POST /en-gb/basket/add/:id/) (3×) (bug report 2 has the exact steps)

### 4. Make "Open a book" work every time (in "Buy a book")

**1 resident** asked for this. Fix.

> "Honestly, I tried to open a book and it broke: the page answered HTTP 500 (GET /en-gb/catalogue/the-moon-is-a-harsh-mistress_17/)." (Leo Ibrahim)

Evidence: "Buy a book" at "Open a book": the page answered HTTP 500 (GET /en-gb/catalogue/the-moon-is-a-harsh-mistress_17/) (1×) (bug report 5 has the exact steps)

### 5. Make "Click 'Add to wish list'" work every time (in "Save to wish list")

**1 resident** asked for this. Fix.

> "I tried carefully, and I tried to click 'Add to wish list' and it broke: the page answered HTTP 500 (POST /en-gb/accounts/wishlists/add/:id/)." (Omar Novak)

Evidence: "Save to wish list" at "Click "Add to wish list"": the page answered HTTP 500 (POST /en-gb/accounts/wishlists/add/:id/) (1×) (bug report 7 has the exact steps)

### 6. Make "Open /en-gb/catalogue/" faster, or show that it is working

**1 resident** asked for this (1 on a phone). Faster.

> "Honestly, I waited so long at 'Open /en-gb/catalogue/' that I gave up." (Kenji Brown)

Evidence: "Search for a book" at "Open /en-gb/catalogue/": gave up waiting (3.3 s) (1×) (bug report 6 has the exact steps)

### 7. Make "Continue to payment" do what people expect

**1 resident** asked for this (1 on a phone). Clearer.

> "I'm not good with these things, but I expected 'Continue to payment' to work, but the page said: 'Oops! We found some errors - please check the error messages below and try again' and 'The postcode 'LS1 4AP' is not valid for Afghanistan'." (Liam Sato)

Evidence: "Buy a book" at "Continue to payment": the page said: "Oops! We found some errors - please check the error messages below and try again" and "The postcode 'LS1 4AP' is not valid for Afghanistan" (2×) (bug report 4 has the exact steps)

### 8. Help people recover after something fails, so they do not give up on the app

**1 resident** asked for this. Keep people.

> "Honestly, after it failed 2 times I stopped using it. Tell me what went wrong and keep what I had done." (Leo Ibrahim)

Evidence: 1 resident stopped using the app after repeated failures.
