The art kit for the bakery's page. Everything here is ready to use. Don't change these files.

Start every page like this:
  <!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Hollis Street Bakery</title><link rel="stylesheet" href="kit/kit.css"></head><body>

Pictures: kit/bun.svg  kit/loaf.svg  kit/croissant.svg  kit/scone.svg  kit/cookie.svg
          kit/biscuit.svg (the dog)  kit/biscuit-in-sweater.svg

Blocks, in the order that works best. Use the ones the page needs, straight inside <body>.

  <header class="top"><b>Hollis Street Bakery</b><span>214 Hollis Street</span></header>

  <section class="hero"><div><h1>Six words or fewer</h1><p>One or two sentences.</p></div><img src="kit/bun.svg" alt=""></section>
  Use class="hero star" instead when a picture of the dog is the main thing. It goes edge to edge.

  <section class="five"> exactly five of: <div><img src="kit/bun.svg" alt=""><h3>Morning bun</h3><p class="price">$4.25</p></div> </section>

  <section class="board"><h2>A heading</h2><ul> <li class="top-five">Morning bun <span>$4.25</span></li> <li>Oat bar <span>$3.25</span></li> </ul></section>
  A price list for the whole menu. Give the best sellers class="top-five" and put them first.

  <section class="words"> three of: <blockquote>Words from a review<cite>Name</cite></blockquote> </section>

  <p class="note">One line people must not miss, such as holiday closing.</p>

  <footer class="foot"><div><h2>Hours</h2><dl><dt>Tuesday to Friday</dt><dd>7:00 to 15:00</dd></dl></div><div><h2>Find us</h2><p>Address and phone</p></div></footer>

For the holiday edition write <body class="sweater">. It knits the whole page into an ugly sweater. Everything else stays the same.
