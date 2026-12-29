// Totals for a cart.
package shop

data class Item(val name: String, val price: Double)

fun total(items: List<Item>): Double {
    var sum = 0.0
    for (item in items) sum += item.price
    return if (sum > 100) sum * 0.9 else sum
}

fun main() {
    println("Total: ${total(listOf(Item("pen", 1.5)))}")
}
