// Totals for a cart.
package shop

case class Item(name: String, price: Double)

object Cart {
  def total(items: List[Item]): Double = {
    val sum = items.map(_.price).sum
    if (sum > 100) sum * 0.9 else sum
  }

  def main(args: Array[String]): Unit =
    println(s"Total: ${total(List(Item("pen", 1.5)))}")
}
