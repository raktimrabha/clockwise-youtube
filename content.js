let bobRossImages = [
    "https://images.seattletimes.com/wp-content/uploads/2019/07/ross1_0723.jpg",
    "https://bit.ly/3Ck6DTU",
    "https://bit.ly/3ozQCVk",
    "https://bit.ly/3omYDN6",
    "https://bit.ly/3osrfoi",
    "https://bit.ly/3qCPjax",
    "https://bit.ly/3CkRXE6",
];

const imgs = document.getElementsByTagName("img");

for (image of imgs) {
    const index = Math.floor(Math.random() * bobRossImages.length);
    image.src = bobRossImages[index];
}