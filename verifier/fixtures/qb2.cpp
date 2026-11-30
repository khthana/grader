class Ticket {
public:
    Ticket(int n) {
        id = n;
    }
private:
    const int id;
};

int main() {
    Ticket t(5);
}
