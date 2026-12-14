<!--
  @component

  A linked card representing a model, showing its scheme image (or the
  photosynthesis scheme with its parts highlighted, or a gradient "biotech"
  placeholder) above a name label.

  ### Props

  - `name: string`
    Model name shown in the label and image `alt` text.
  - `href: string`
    Destination the whole card links to.
  - `image?: string`
    Optional scheme image URL.
  - `parts?: Part[]`
    Parts of photosynthesis the model covers; without `image` they are shown
    highlighted on the photosynthesis scheme. Without either, a placeholder.
  - `unreviewed?: boolean`
    Shows a "Not reviewed" badge: no human has reviewed the model yet.
  - `styleVars?: { mediaHeight?: string; fallbackIconSize?: string }`
    Optional overrides for CSS custom properties.

  ### Example

  ```svelte
  <CardModel name="Poolman 2000" href="/models/poolman2000" image="/p2000.svg" />
  ```
-->
<script lang="ts">
  import type { Part } from "../tags";
  import { toStyleString } from "../utils";
  import PhotosynthesisScheme from "./PhotosynthesisScheme.svelte";

  let {
    name,
    href,
    image,
    parts = [],
    license,
    unreviewed = false,
    styleVars = {},
  }: {
    name: string;
    href: string;
    image?: string;
    parts?: readonly Part[];
    license?: string;
    unreviewed?: boolean;
    styleVars?: {
      mediaHeight?: string;
      fallbackIconSize?: string;
    };
  } = $props();

  let cardCssVars = $derived({
    ...(styleVars.mediaHeight
      ? { "--card-model-media-height": styleVars.mediaHeight }
      : {}),
    ...(styleVars.fallbackIconSize
      ? { "--card-model-fallback-icon-size": styleVars.fallbackIconSize }
      : {}),
  });
</script>

<a
  href={href}
  class="card"
  style={toStyleString(cardCssVars)}
>
  <div class="media">
    {#if image}
      <img
        src={image}
        alt="{name} scheme"
        loading="lazy"
        decoding="async"
      />
    {:else if parts.length > 0}
      <div class="scheme">
        <PhotosynthesisScheme highlighted={(part) => parts.includes(part)} />
      </div>
    {:else}
      <div class="fallback">
        <span class="material-symbols-outlined">biotech</span>
      </div>
    {/if}
    <!-- The license credits the scheme image, so it has nothing to say
         about our own photosynthesis scheme. -->
    {#if unreviewed}
      <span class="unreviewed">Not reviewed</span>
    {/if}
    {#if license && image}
      <span class="copyright">
        {license}
      </span>
    {/if}
  </div>
  <div class="label">
    <span>{name}</span>
  </div>
</a>

<style>
  .card {
    --card-model-media-height: 160px;
    --card-model-fallback-icon-size: 3rem;
    display: flex;
    flex-direction: column;
    transition:
      transform var(--transition),
      box-shadow var(--transition);
    box-shadow: var(--shadow);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    overflow: hidden;
    color: var(--slate);
    text-decoration: none;
  }

  .card:hover {
    @media (prefers-reduced-motion: no-preference) {
      transform: translateY(-3px);
    }
    box-shadow:
      2px 5px 12px 0 rgba(0, 0, 0, 0.15),
      var(--shadow-primary);
    color: var(--color-primary);

    .fallback {
      background: linear-gradient(
        135deg,
        rgba(from var(--slate-500) r g b / 1) 0%,
        rgba(from var(--slate) r g b / 1) 100%
      );
    }
  }

  .media {
    position: relative;
    flex-shrink: 0;
    height: var(--card-model-media-height);
    overflow: hidden;
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .scheme {
    padding: var(--space-2);
    height: 100%;
  }

  .fallback {
    --alpha: 0.8;
    display: flex;
    justify-content: center;
    align-items: center;
    transition:
      transform var(--transition),
      box-shadow var(--transition);
    background: linear-gradient(
      135deg,
      rgba(from var(--slate-500) r g b / var(--alpha)) 0%,
      rgba(from var(--slate) r g b / var(--alpha)) 100%
    );
    width: 100%;
    height: 100%;
  }

  .fallback span {
    color: rgba(255, 255, 255, 0.85);
    font-size: var(--card-model-fallback-icon-size);
  }

  .label {
    padding: 0.75rem 1rem;
    font-weight: var(--weight-medium);
    font-size: var(--text-sm);
  }

  .unreviewed {
    position: absolute;
    top: var(--space-2);
    right: var(--space-2);
    border-radius: var(--radius-full);
    background: var(--color-accent);
    padding: 2px 8px;
    pointer-events: none;
    color: var(--slate);
    font-weight: var(--weight-semibold);
    font-size: var(--text-callout);
  }

  .copyright {
    position: absolute;
    bottom: 0;
    left: 0;
    border-top-right-radius: 12px;
    background-color: rgba(0, 0, 0, 0.7);
    padding: 2px 8px;
    width: auto;
    max-width: 85%;
    pointer-events: none;
    color: white;
    font-size: var(--text-callout);
    white-space: nowrap;
  }
</style>
