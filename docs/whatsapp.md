# Automatic WhatsApp messages

Each restaurant connects its own WhatsApp Business number. You need the server on a public https address.

## 1. Once per server

1. Create an app of type **Business** at [developers.facebook.com](https://developers.facebook.com) and add the **WhatsApp** product.
2. Set `WHATSAPP_APP_SECRET` to the app secret (**App settings > Basic**).
3. Set `WHATSAPP_VERIFY_TOKEN` to a long random text of your choice. On Render, add both under **Environment**. Restart the server.
4. In **WhatsApp > Configuration**, set the callback URL to `https://YOUR-ADDRESS/api/whatsapp/webhook`, enter the same verify token, and subscribe to **messages**.

## 2. Once per restaurant

Create these four templates in WhatsApp Manager. Category: **Utility**. Language: **English** (`en`). Keep the names, the order of the variables and the order of the buttons. You can change the wording around the variables.

**`waitlist_joined`**

> Hi {{1}}, you are on the waitlist at {{2}} for {{3}}. Expected wait: {{4}}. We send you a message when your table is ready.

Variables: name, restaurant, party size ("4 people"), wait ("20 to 30 min").
Buttons: quick reply `Leave the waitlist`, then website `See my place` with the dynamic URL `https://YOUR-ADDRESS/q/{{1}}`.

**`waitlist_nearly`**

> Hi {{1}}, it is nearly your turn at {{2}}. Please come back to the restaurant now.

Variables: name, restaurant.
Buttons: quick replies `On my way`, `I need more time`.

**`waitlist_ready`**

> Hi {{1}}, table {{2}} is ready for you at {{3}}. Please come to the front desk within {{4}} minutes.

Variables: name, table, restaurant, minutes.
Buttons: quick replies `On my way`, `I need more time`, `Cancel`, then website `See details` with the dynamic URL `https://YOUR-ADDRESS/q/{{1}}`.

**`waitlist_reminder`**

> Hi {{1}}, we can hold your table for only a few more minutes. Are you on the way?

Variables: name.
Buttons: quick replies `On my way`, `I need more time`.

## 3. Connect

1. Create a permanent access token for a system user with the permission `whatsapp_business_messaging`.
2. In the app, open **Setup > Messages > Automatic**. Enter the **phone number ID** (not the phone number) and the token.
3. Join the waitlist with your own phone to test it.

A message that Meta refuses shows as "WhatsApp message not delivered" in the guest's row, with the reason in the guest's details.
