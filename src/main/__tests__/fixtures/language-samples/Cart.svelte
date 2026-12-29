<!-- Totals for a cart. -->
<script lang="ts">
  type Item = { name: string; price: number }
  export let items: Item[] = [{ name: 'pen', price: 1.5 }]
  $: total = items.reduce((sum, item) => sum + item.price, 0)
</script>

<ul class="cart">
  {#each items as item (item.name)}
    <li on:click={() => (items = [])}>{item.name}: {item.price.toFixed(2)}</li>
  {/each}
</ul>
{#if total > 100}
  <p>Total: {total * 0.9}</p>
{/if}

<style>
  .cart { margin: 0; }
  .cart li:hover { font-weight: 600; }
</style>
