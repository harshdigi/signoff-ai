<!-- Totals for a cart. -->
<script setup lang="ts">
import { computed, ref } from 'vue'

type Item = { name: string; price: number }
const items = ref<Item[]>([{ name: 'pen', price: 1.5 }])
const total = computed(() => items.value.reduce((sum, item) => sum + item.price, 0))
</script>

<template>
  <ul class="cart">
    <li v-for="item in items" :key="item.name">{{ item.name }}: {{ item.price.toFixed(2) }}</li>
  </ul>
  <p v-if="total > 100" @click="items = []">Total: {{ total * 0.9 }}</p>
</template>

<style scoped>
.cart { margin: 0; color: v-bind(colour); }
.cart li:hover { font-weight: 600; }
</style>
