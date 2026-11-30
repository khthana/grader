#include <iostream>

class Stock {
public:
    Stock(int n) : count(n), total(count * 10) {}
    void print() const {
        std::cout << count << " " << total << '\n';
    }
private:
    int total;
    int count;
};

int main() {
    Stock s(3);
    s.print();
}
