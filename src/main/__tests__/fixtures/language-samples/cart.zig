// Totals for a cart.
const std = @import("std");

const Item = struct { name: []const u8, price: f64 };

pub fn total(items: []const Item) f64 {
    var sum: f64 = 0;
    for (items) |item| sum += item.price;
    return if (sum > 100) sum * 0.9 else sum;
}

pub fn main() !void {
    const items = [_]Item{.{ .name = "pen", .price = 1.5 }};
    std.debug.print("Total: {d}\n", .{total(&items)});
}
