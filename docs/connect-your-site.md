# Connect the site you already have

Add one line to your pages, just before `</body>`. Use the address where your TeenyXS runs.

```html
<script src="https://cms.example.com/embed.js"></script>
```

Then in the dashboard go to **Settings**, fill in "Address of your real site", and press **Edit on your site**. Your site opens with a small bar at the bottom.

- Press **Adopt** and click any text or image. It is now managed by TeenyXS.
- Click any outlined part to edit it in place.

Adopted parts are found again by their position on the page. If you later change the page layout, a part can lose its place. To make it permanent, add the attribute the bar suggests to that element:

```html
<h1 data-teeny="blocks/tagline">Shown until the content loads</h1>
```

More things you can drop in:

```html
<!-- One field of any entry -->
<div data-teeny="pages/about"></div>
<span data-teeny="team/mira" data-field="role"></span>
<img data-teeny="blocks/logo">

<!-- A list. The template is optional. {{name}} is escaped, {{{name}}} is HTML. -->
<div data-teeny-list="posts" data-limit="5">
  <template><article><h3><a href="{{url}}">{{title}}</a></h3>{{{body}}}</article></template>
</div>

<!-- A form made in the dashboard -->
<div data-teeny-form="contact"></div>

<!-- Set the page title, description and JSON-LD from an entry -->
<script src="https://cms.example.com/embed.js" data-page="pages/about"></script>
```

Whatever is already in your HTML stays visible if the CMS cannot be reached, so your site never goes blank.

You can do all of this without a mouse. Press Tab to move to an outlined part and Enter to edit it. Ctrl+Enter saves and Esc cancels.

## Share links and suggestions

In **Share links**, pick a page or a collection, choose "Suggest changes" or "Edit directly", and send the link. The person opens your site through it and edits on the page.

Suggestions show up under **Suggestions** with the current and the proposed text side by side. Approve or reject each one.

[Back to the README](../README.md)
