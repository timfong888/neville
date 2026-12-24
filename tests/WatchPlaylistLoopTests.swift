import Foundation

@main
struct WatchPlaylistLoopTests {
    static func played(order: [String], start: String, target: Int) -> [String] {
        var current = order.firstIndex(of: start)!
        var completed = 0
        var result: [String] = []
        while completed < target {
            let item = order[current]
            result.append(item)
            if completesPlaylistLoop(current: item, start: start, order: order) {
                completed += 1
            }
            current = (current + 1) % order.count
        }
        return result
    }

    static func main() {
        let order = ["A", "B", "C"]
        precondition(played(order: order, start: "B", target: 1) == ["B", "C", "A"])
        precondition(played(order: order, start: "C", target: 1) == ["C", "A", "B"])
        precondition(played(order: order, start: "B", target: 2) == ["B", "C", "A", "B", "C", "A"])
        precondition(played(order: order, start: "A", target: 1) == order)
        precondition(played(order: ["A"], start: "A", target: 2) == ["A", "A"])
        print("Watch playlist loop tests passed")
    }
}
