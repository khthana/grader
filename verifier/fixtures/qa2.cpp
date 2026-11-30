#include <iostream>
#include <string>

class P {
public:
    P(const std::string& n) : name(n) { std::cout << "+" << name << '\n'; }
    ~P() { std::cout << "-" << name << '\n'; }
private:
    std::string name;
};

class Box {
public:
    Box() : second("s"), first("f") { std::cout << "box\n"; }
    ~Box() { std::cout << "~box\n"; }
private:
    P first;
    P second;
};

int main() {
    for (int i = 0; i < 2; ++i) {
        P x("x");
    }
    Box b;
}
